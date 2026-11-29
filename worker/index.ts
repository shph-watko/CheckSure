import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { jwtVerify, createRemoteJWKSet } from "jose";
import { z } from "zod";
import type { Env, User } from "./types";
import {
  createLookupHash,
  createPkceChallenge,
  decryptText,
  digestSession,
  encryptText,
  isAdmin,
  maskSubject,
  normalizeSubject,
  randomToken,
  sha256Hex,
} from "./crypto";

const SESSION_COOKIE = "checksure_session";
const OAUTH_COOKIE = "checksure_oauth_state";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
const OAUTH_SECONDS = 60 * 10;
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const app = new Hono<{ Bindings: Env }>();

const subjectTypes = ["bank_account", "phone", "promptpay", "seller_name", "social_url", "website", "other"] as const;
const reportSchema = z.object({
  subjectRole: z.enum(["seller", "buyer"]),
  category: z.enum([
    "ไม่ส่งสินค้า / ไม่ชำระเงิน",
    "ส่งสินค้าไม่ตรงปก",
    "สินค้าปลอม / ไม่ตรงรายละเอียด",
    "ปลอมสลิป / แจ้งโอนเท็จ",
    "เรียกเก็บเงินเพิ่ม / หลอกโอนซ้ำ",
    "ปิดร้าน / ติดต่อไม่ได้",
    "ข่มขู่ / กลั่นแกล้ง",
    "อื่น ๆ",
  ]),
  subjectType: z.enum(subjectTypes),
  subjectValue: z.string().trim().min(3).max(180),
  description: z.string().trim().min(30).max(5000),
  lossAmount: z.number().int().min(0).max(100000000).nullable().optional(),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
const appealSchema = z.object({ explanation: z.string().trim().min(30).max(5000) });
const moderationSchema = z.object({
  status: z.enum(["published", "rejected", "removed"]),
  publicSummary: z.string().trim().max(700).optional(),
  moderationNote: z.string().trim().max(1000).optional(),
});
const appealModerationSchema = z.object({
  status: z.enum(["accepted", "rejected", "need_more_info"]),
  adminNote: z.string().trim().max(1000).optional(),
});
const alertSchema = z.object({ subjectType: z.enum(subjectTypes), subjectValue: z.string().trim().min(3).max(180) });
const articleSchema = z.object({
  slug: z.string().trim().min(3).max(100).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(5).max(180),
  summary: z.string().trim().min(10).max(300),
  category: z.string().trim().min(2).max(60),
  bodyMarkdown: z.string().trim().min(20).max(20000),
  isPublished: z.boolean(),
});

function jsonError(c: Context<{ Bindings: Env }>, message: string, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 = 400) {
  return c.json({ error: message }, status);
}

function cookieOptions(c: Context<{ Bindings: Env }>, maxAge: number) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax" as const,
    path: "/",
    maxAge,
  };
}

async function currentUser(c: Context<{ Bindings: Env }>): Promise<User | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const sessionHash = await digestSession(c.env, token);
  const now = Math.floor(Date.now() / 1000);
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.avatar_url, u.email_verified
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.session_hash = ? AND s.expires_at > ? AND u.email_verified = 1`,
  ).bind(sessionHash, now).first<User>();
  if (!row) {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return null;
  }
  await c.env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE session_hash = ?")
    .bind(now, sessionHash).run();
  return row;
}

async function requireUser(c: Context<{ Bindings: Env }>): Promise<User | null> {
  const user = await currentUser(c);
  if (!user) return null;
  return user;
}

async function requireAdmin(c: Context<{ Bindings: Env }>): Promise<User | null> {
  const user = await currentUser(c);
  return user && isAdmin(c.env, user.email) ? user : null;
}

async function writeAudit(
  env: Env,
  adminId: string,
  action: string,
  entityType: string,
  entityId: string,
  details?: Record<string, unknown>,
) {
  await env.DB.prepare(
    "INSERT INTO admin_audit (id, admin_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), adminId, action, entityType, entityId, details ? JSON.stringify(details) : null).run();
}

function makePublicId(prefix: "CS" | "AP") {
  const date = new Date();
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${prefix}-${y}${m}${d}-${randomToken(4).slice(0, 6).toUpperCase()}`;
}

function isValidEvidenceFile(file: File, bytes: Uint8Array): boolean {
  const type = file.type.toLowerCase();
  if (type === "application/pdf") return new TextDecoder().decode(bytes.slice(0, 4)) === "%PDF";
  if (type === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  if (type === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === "image/webp") return new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  return false;
}

app.use("/api/*", async (c, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
    const origin = c.req.header("Origin");
    if (!origin || origin !== new URL(c.req.url).origin) return jsonError(c, "คำขอนี้ไม่ผ่านการตรวจสอบแหล่งที่มา", 403);
  }
  await next();
});

app.get("/api/health", (c) => c.json({ ok: true, service: "checksure-api" }));

// Google OAuth only. No username/password routes exist in this application.
app.get("/api/auth/google", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET || !c.env.APP_BASE_URL) {
    return jsonError(c, "ยังไม่ได้ตั้งค่า Google OAuth ใน Cloudflare Worker", 500);
  }
  const state = randomToken(32);
  const nonce = randomToken(32);
  const codeVerifier = randomToken(48);
  const codeChallenge = await createPkceChallenge(codeVerifier);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    "INSERT INTO oauth_states (state_hash, nonce, code_verifier, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(await sha256Hex(state), nonce, codeVerifier, now, now + OAUTH_SECONDS).run();
  setCookie(c, OAUTH_COOKIE, state, cookieOptions(c, OAUTH_SECONDS));

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", c.env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", `${c.env.APP_BASE_URL.replace(/\/$/, "")}/api/auth/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return c.redirect(url.toString());
});

app.get("/api/auth/callback", async (c) => {
  const state = c.req.query("state");
  const code = c.req.query("code");
  const cookieState = getCookie(c, OAUTH_COOKIE);
  deleteCookie(c, OAUTH_COOKIE, { path: "/" });
  if (!state || !cookieState || state !== cookieState || !code) return c.redirect("/?auth=failed");

  const stateHash = await sha256Hex(state);
  const now = Math.floor(Date.now() / 1000);
  const oauthState = await c.env.DB.prepare(
    "SELECT nonce, code_verifier, expires_at FROM oauth_states WHERE state_hash = ? AND expires_at > ?",
  ).bind(stateHash, now).first<{ nonce: string; code_verifier: string; expires_at: number }>();
  await c.env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?").bind(stateHash).run();
  if (!oauthState) return c.redirect("/?auth=expired");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${c.env.APP_BASE_URL.replace(/\/$/, "")}/api/auth/callback`,
      grant_type: "authorization_code",
      code_verifier: oauthState.code_verifier,
    }),
  });
  if (!tokenResponse.ok) return c.redirect("/?auth=failed");
  const tokens = await tokenResponse.json() as { id_token?: string };
  if (!tokens.id_token) return c.redirect("/?auth=failed");

  try {
    const { payload } = await jwtVerify(tokens.id_token, GOOGLE_JWKS, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: c.env.GOOGLE_CLIENT_ID,
    });
    if (
      payload.nonce !== oauthState.nonce ||
      payload.email_verified !== true ||
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string"
    ) return c.redirect("/?auth=unverified");

    const userId = crypto.randomUUID();
    const displayName = typeof payload.name === "string" ? payload.name : payload.email;
    const avatarUrl = typeof payload.picture === "string" ? payload.picture : null;
    await c.env.DB.prepare(
      `INSERT INTO users (id, google_sub, email, display_name, avatar_url, email_verified)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email,
       display_name = excluded.display_name, avatar_url = excluded.avatar_url,
       email_verified = 1, updated_at = datetime('now'), last_login_at = datetime('now')`,
    ).bind(userId, payload.sub, payload.email.toLowerCase(), displayName, avatarUrl).run();
    const user = await c.env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(payload.sub).first<{ id: string }>();
    if (!user) return c.redirect("/?auth=failed");

    const sessionToken = randomToken(40);
    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    await c.env.DB.prepare(
      "INSERT INTO sessions (session_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(await digestSession(c.env, sessionToken), user.id, now, expiresAt, now).run();
    setCookie(c, SESSION_COOKIE, sessionToken, cookieOptions(c, SESSION_SECONDS));
    return c.redirect(`${c.env.APP_BASE_URL.replace(/\/$/, "")}/account?login=success`);
  } catch {
    return c.redirect("/?auth=failed");
  }
});

app.get("/api/auth/me", async (c) => {
  const user = await currentUser(c);
  return c.json({ user: user ? { ...user, isAdmin: isAdmin(c.env, user.email) } : null });
});

app.post("/api/auth/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE session_hash = ?").bind(await digestSession(c.env, token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/stats", async (c) => {
  const [reports, sellers, buyers, latest] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'published'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'published' AND subject_role = 'seller'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'published' AND subject_role = 'buyer'").first<{ count: number }>(),
    c.env.DB.prepare(
      `SELECT r.public_id, r.subject_role, r.category, r.public_summary, r.created_at,
       (SELECT masked_value FROM report_subjects s WHERE s.report_id = r.id LIMIT 1) AS masked_value
       FROM reports r WHERE r.status = 'published' ORDER BY r.created_at DESC LIMIT 5`,
    ).all<ReportRow>(),
  ]);
  return c.json({
    reports: reports?.count ?? 0,
    sellers: sellers?.count ?? 0,
    buyers: buyers?.count ?? 0,
    latest: latest.results ?? [],
  });
});

app.get("/api/reports/search", async (c) => {
  const query = (c.req.query("q") ?? "").trim();
  if (query.length < 3 || query.length > 180) return jsonError(c, "กรุณากรอกข้อมูลค้นหาอย่างน้อย 3 ตัวอักษร");
  const hashes = await Promise.all(subjectTypes.map((type) => createLookupHash(c.env, type, query)));
  const placeholders = hashes.map(() => "?").join(",");
  const result = await c.env.DB.prepare(
    `SELECT DISTINCT r.public_id, r.subject_role, r.category, r.public_summary, r.created_at,
       s.subject_type, s.masked_value,
       (SELECT COUNT(DISTINCT r2.id) FROM report_subjects s2 JOIN reports r2 ON r2.id = s2.report_id
        WHERE s2.lookup_hash = s.lookup_hash AND r2.status = 'published') AS report_count
     FROM report_subjects s JOIN reports r ON r.id = s.report_id
     WHERE s.lookup_hash IN (${placeholders}) AND r.status = 'published'
     ORDER BY r.created_at DESC LIMIT 30`,
  ).bind(...hashes).all();
  return c.json({ results: result.results ?? [], searched: true, note: "ผลการค้นหาครอบคลุมเฉพาะรายงานที่ผ่านการตรวจสอบและเผยแพร่แล้ว" });
});

app.get("/api/reports", async (c) => {
  const role = c.req.query("role");
  const category = c.req.query("category");
  const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 20) || 20));
  const conditions = ["r.status = 'published'"];
  const values: (string | number)[] = [];
  if (role === "seller" || role === "buyer") { conditions.push("r.subject_role = ?"); values.push(role); }
  if (category && category.length <= 80) { conditions.push("r.category = ?"); values.push(category); }
  values.push(limit);
  const rows = await c.env.DB.prepare(
    `SELECT r.public_id, r.subject_role, r.category, r.public_summary, r.loss_amount, r.occurred_on, r.created_at,
      (SELECT masked_value FROM report_subjects s WHERE s.report_id = r.id LIMIT 1) AS masked_value
     FROM reports r WHERE ${conditions.join(" AND ")} ORDER BY r.created_at DESC LIMIT ?`,
  ).bind(...values).all();
  return c.json({ reports: rows.results ?? [] });
});

app.get("/api/reports/:publicId", async (c) => {
  const report = await c.env.DB.prepare(
    `SELECT r.public_id, r.subject_role, r.category, r.public_summary, r.loss_amount, r.occurred_on, r.created_at,
      (SELECT masked_value FROM report_subjects s WHERE s.report_id = r.id LIMIT 1) AS masked_value
     FROM reports r WHERE r.public_id = ? AND r.status = 'published'`,
  ).bind(c.req.param("publicId")).first();
  if (!report) return jsonError(c, "ไม่พบรายงานที่เผยแพร่แล้ว", 404);
  const related = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT r.id) AS count FROM reports r
     JOIN report_subjects s ON s.report_id = r.id
     WHERE s.lookup_hash = (SELECT lookup_hash FROM report_subjects s2 JOIN reports r2 ON r2.id=s2.report_id WHERE r2.public_id=? LIMIT 1)
       AND r.status='published'`,
  ).bind(c.req.param("publicId")).first<{ count: number }>();
  return c.json({ report, relatedPublishedReports: related?.count ?? 1 });
});

app.post("/api/reports", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งรายงาน", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "กรุณาตรวจสอบข้อมูลที่กรอก", issues: parsed.error.issues }, 400);
  const dailyCount = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM reports WHERE reporter_user_id = ? AND created_at >= datetime('now', '-1 day')",
  ).bind(user.id).first<{ count: number }>();
  if ((dailyCount?.count ?? 0) >= 5) return jsonError(c, "ส่งรายงานได้ไม่เกิน 5 รายการต่อ 24 ชั่วโมง", 429);

  const value = parsed.data.subjectValue.trim();
  if (normalizeSubject(value).length < 3) return jsonError(c, "ข้อมูลที่ใช้ตรวจสอบสั้นเกินไป");
  const reportId = crypto.randomUUID();
  const subjectId = crypto.randomUUID();
  const publicId = makePublicId("CS");
  const lookupHash = await createLookupHash(c.env, parsed.data.subjectType, value);
  const ciphertext = await encryptText(c.env, value);
  const descriptionCiphertext = await encryptText(c.env, parsed.data.description);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO reports (id, public_id, reporter_user_id, subject_role, category, description_ciphertext, loss_amount, occurred_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(reportId, publicId, user.id, parsed.data.subjectRole, parsed.data.category, descriptionCiphertext,
      parsed.data.lossAmount ?? null, parsed.data.occurredOn ?? null),
    c.env.DB.prepare(
      `INSERT INTO report_subjects (id, report_id, subject_type, lookup_hash, value_ciphertext, masked_value)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(subjectId, reportId, parsed.data.subjectType, lookupHash, ciphertext, maskSubject(parsed.data.subjectType, value)),
  ]);
  return c.json({ ok: true, publicId, status: "pending", message: "รับรายงานแล้ว รายงานจะยังไม่แสดงต่อสาธารณะจนกว่าจะผ่านการตรวจสอบ" }, 201);
});

app.post("/api/reports/:publicId/evidence", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบก่อนแนบหลักฐาน", 401);
  const report = await c.env.DB.prepare(
    "SELECT id FROM reports WHERE public_id = ? AND reporter_user_id = ?",
  ).bind(c.req.param("publicId"), user.id).first<{ id: string }>();
  if (!report) return jsonError(c, "ไม่พบรายงานของคุณ", 404);
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(c, "กรุณาเลือกไฟล์หลักฐาน");
  if (file.size > 8 * 1024 * 1024) return jsonError(c, "ไฟล์ต้องมีขนาดไม่เกิน 8 MB", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isValidEvidenceFile(file, bytes)) return jsonError(c, "รองรับเฉพาะไฟล์ JPG, PNG, WebP และ PDF ที่ตรวจสอบชนิดไฟล์แล้ว", 415);
  const safeName = file.name.replace(/[^\wก-๙.-]/g, "_").slice(0, 100) || "evidence";
  const objectKey = `reports/${report.id}/${crypto.randomUUID()}`;
  const digest = await sha256Hex(bytes);
  await c.env.EVIDENCE_BUCKET.put(objectKey, bytes, {
    httpMetadata: { contentType: file.type },
    customMetadata: { reportId: report.id, uploadedBy: user.id, originalName: safeName },
  });
  const evidenceId = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO evidence_files (id, report_id, uploaded_by, object_key, original_name, content_type, byte_size, sha256)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(evidenceId, report.id, user.id, objectKey, safeName, file.type, file.size, digest).run();
  return c.json({ ok: true, evidenceId }, 201);
});

app.get("/api/me", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  return c.json({ user: { ...user, isAdmin: isAdmin(c.env, user.email) } });
});

app.get("/api/me/reports", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const rows = await c.env.DB.prepare(
    `SELECT r.public_id, r.subject_role, r.category, r.status, r.created_at,
      (SELECT masked_value FROM report_subjects s WHERE s.report_id = r.id LIMIT 1) AS masked_value
     FROM reports r WHERE r.reporter_user_id = ? ORDER BY r.created_at DESC LIMIT 100`,
  ).bind(user.id).all();
  return c.json({ reports: rows.results ?? [] });
});

app.post("/api/reports/:publicId/appeals", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งคำชี้แจง", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = appealSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "คำชี้แจงต้องมีความยาวอย่างน้อย 30 ตัวอักษร");
  const report = await c.env.DB.prepare(
    "SELECT id, status FROM reports WHERE public_id = ? AND status IN ('published', 'disputed')",
  ).bind(c.req.param("publicId")).first<{ id: string; status: string }>();
  if (!report) return jsonError(c, "ไม่พบรายงานที่สามารถยื่นอุทธรณ์ได้", 404);
  const duplicate = await c.env.DB.prepare(
    "SELECT id FROM appeals WHERE report_id = ? AND appellant_user_id = ? AND status IN ('pending', 'need_more_info')",
  ).bind(report.id, user.id).first();
  if (duplicate) return jsonError(c, "คุณมีคำอุทธรณ์ที่กำลังดำเนินการสำหรับรายงานนี้แล้ว", 409);
  const appealId = crypto.randomUUID();
  const publicId = makePublicId("AP");
  const explanationCiphertext = await encryptText(c.env, parsed.data.explanation);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO appeals (id, public_id, report_id, appellant_user_id, explanation_ciphertext) VALUES (?, ?, ?, ?, ?)",
    ).bind(appealId, publicId, report.id, user.id, explanationCiphertext),
    c.env.DB.prepare("UPDATE reports SET status = 'disputed', updated_at = datetime('now') WHERE id = ?").bind(report.id),
  ]);
  return c.json({ ok: true, publicId, message: "รับคำอุทธรณ์แล้ว และซ่อนรายงานระหว่างตรวจสอบ" }, 201);
});

app.get("/api/me/appeals", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const rows = await c.env.DB.prepare(
    `SELECT a.public_id, a.status, a.created_at, r.public_id AS report_public_id
     FROM appeals a JOIN reports r ON r.id = a.report_id
     WHERE a.appellant_user_id = ? ORDER BY a.created_at DESC LIMIT 100`,
  ).bind(user.id).all();
  return c.json({ appeals: rows.results ?? [] });
});

app.get("/api/me/alerts", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const rows = await c.env.DB.prepare(
    `SELECT id, subject_type, masked_value, created_at,
       (SELECT COUNT(DISTINCT r.id) FROM reports r JOIN report_subjects s ON s.report_id = r.id
        WHERE s.lookup_hash = saved_alerts.lookup_hash AND r.status = 'published') AS matching_reports
     FROM saved_alerts WHERE user_id = ? ORDER BY created_at DESC`,
  ).bind(user.id).all();
  return c.json({ alerts: rows.results ?? [] });
});

app.post("/api/me/alerts", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = alertSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลสำหรับแจ้งเตือนไม่ถูกต้อง");
  const lookupHash = await createLookupHash(c.env, parsed.data.subjectType, parsed.data.subjectValue);
  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO saved_alerts (id, user_id, subject_type, lookup_hash, masked_value) VALUES (?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), user.id, parsed.data.subjectType, lookupHash,
    maskSubject(parsed.data.subjectType, parsed.data.subjectValue)).run();
  return c.json({ ok: true }, 201);
});

app.delete("/api/me/alerts/:id", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  await c.env.DB.prepare("DELETE FROM saved_alerts WHERE id = ? AND user_id = ?").bind(c.req.param("id"), user.id).run();
  return c.json({ ok: true });
});

app.get("/api/knowledge", async (c) => {
  const rows = await c.env.DB.prepare(
    "SELECT slug, title, summary, category, published_at FROM articles WHERE is_published = 1 ORDER BY published_at DESC LIMIT 50",
  ).all();
  return c.json({ articles: rows.results ?? [] });
});

app.get("/api/knowledge/:slug", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT slug, title, summary, category, body_markdown, published_at FROM articles WHERE slug = ? AND is_published = 1",
  ).bind(c.req.param("slug")).first();
  if (!row) return jsonError(c, "ไม่พบบทความ", 404);
  return c.json({ article: row });
});

// Admin-only moderation queue. Private target values and unredacted descriptions never reach public endpoints.
app.get("/api/admin/summary", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const [pending, appeals, published, users] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'pending'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM appeals WHERE status IN ('pending', 'need_more_info')").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM reports WHERE status = 'published'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM users").first<{ count: number }>(),
  ]);
  return c.json({ pendingReports: pending?.count ?? 0, pendingAppeals: appeals?.count ?? 0, publishedReports: published?.count ?? 0, members: users?.count ?? 0 });
});

app.get("/api/admin/reports", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const status = c.req.query("status") ?? "pending";
  if (!["pending", "published", "rejected", "disputed", "removed"].includes(status)) return jsonError(c, "สถานะไม่ถูกต้อง");
  const rows = await c.env.DB.prepare(
    `SELECT r.id, r.public_id, r.subject_role, r.category, r.description_ciphertext, r.loss_amount, r.occurred_on,
      r.status, r.created_at, u.email AS reporter_email,
      s.subject_type, s.value_ciphertext, s.masked_value,
      (SELECT COUNT(*) FROM evidence_files e WHERE e.report_id = r.id) AS evidence_count
     FROM reports r JOIN users u ON u.id = r.reporter_user_id
     LEFT JOIN report_subjects s ON s.report_id = r.id
     WHERE r.status = ? ORDER BY r.created_at ASC LIMIT 100`,
  ).bind(status).all<{
    id: string; public_id: string; subject_role: string; category: string; description_ciphertext: string;
    loss_amount: number | null; occurred_on: string | null; status: string; created_at: string; reporter_email: string;
    subject_type: string; value_ciphertext: string; masked_value: string; evidence_count: number;
  }>();
  const reports = await Promise.all((rows.results ?? []).map(async (row) => ({
    id: row.id,
    publicId: row.public_id,
    subjectRole: row.subject_role,
    category: row.category,
    description: await decryptText(c.env, row.description_ciphertext),
    subjectType: row.subject_type,
    subjectValue: await decryptText(c.env, row.value_ciphertext),
    maskedValue: row.masked_value,
    lossAmount: row.loss_amount,
    occurredOn: row.occurred_on,
    status: row.status,
    reporterEmail: row.reporter_email,
    evidenceCount: row.evidence_count,
    createdAt: row.created_at,
  })));
  return c.json({ reports });
});

app.patch("/api/admin/reports/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = moderationSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลการพิจารณาไม่ถูกต้อง");
  if (parsed.data.status === "published" && (!parsed.data.publicSummary || parsed.data.publicSummary.length < 20)) {
    return jsonError(c, "ก่อนเผยแพร่ต้องเขียนสรุปสาธารณะที่ผ่านการตรวจข้อมูลส่วนบุคคลแล้ว อย่างน้อย 20 ตัวอักษร");
  }
  const report = await c.env.DB.prepare("SELECT id FROM reports WHERE id = ?").bind(c.req.param("id")).first();
  if (!report) return jsonError(c, "ไม่พบรายงาน", 404);
  await c.env.DB.prepare(
    `UPDATE reports SET status = ?, public_summary = ?, moderation_note = ?, moderator_user_id = ?,
     moderated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
  ).bind(parsed.data.status, parsed.data.status === "published" ? parsed.data.publicSummary : null,
    parsed.data.moderationNote ?? null, admin.id, c.req.param("id")).run();
  await writeAudit(c.env, admin.id, `report_${parsed.data.status}`, "report", c.req.param("id"), { status: parsed.data.status });
  return c.json({ ok: true });
});

app.get("/api/admin/appeals", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    `SELECT a.id, a.public_id, a.status, a.explanation_ciphertext, a.created_at,
      r.id AS report_id, r.public_id AS report_public_id, u.email AS appellant_email
     FROM appeals a JOIN reports r ON r.id = a.report_id JOIN users u ON u.id = a.appellant_user_id
     WHERE a.status IN ('pending', 'need_more_info') ORDER BY a.created_at ASC LIMIT 100`,
  ).all<{ id: string; public_id: string; status: string; explanation_ciphertext: string; created_at: string; report_id: string; report_public_id: string; appellant_email: string }>();
  const appeals = await Promise.all((rows.results ?? []).map(async (row) => ({
    id: row.id, publicId: row.public_id, status: row.status,
    explanation: await decryptText(c.env, row.explanation_ciphertext),
    createdAt: row.created_at, reportId: row.report_id, reportPublicId: row.report_public_id, appellantEmail: row.appellant_email,
  })));
  return c.json({ appeals });
});

app.patch("/api/admin/appeals/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = appealModerationSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลการพิจารณาไม่ถูกต้อง");
  const appeal = await c.env.DB.prepare("SELECT id, report_id FROM appeals WHERE id = ?").bind(c.req.param("id")).first<{ id: string; report_id: string }>();
  if (!appeal) return jsonError(c, "ไม่พบคำอุทธรณ์", 404);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE appeals SET status = ?, admin_note = ?, moderator_user_id = ?, moderated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    ).bind(parsed.data.status, parsed.data.adminNote ?? null, admin.id, appeal.id),
    c.env.DB.prepare(
      `UPDATE reports SET status = ?, updated_at = datetime('now') WHERE id = ?`,
    ).bind(parsed.data.status === "accepted" ? "removed" : parsed.data.status === "rejected" ? "published" : "disputed", appeal.report_id),
  ]);
  await writeAudit(c.env, admin.id, `appeal_${parsed.data.status}`, "appeal", appeal.id, { reportId: appeal.report_id });
  return c.json({ ok: true });
});

app.get("/api/admin/evidence/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const row = await c.env.DB.prepare("SELECT object_key, original_name, content_type FROM evidence_files WHERE id = ?")
    .bind(c.req.param("id")).first<{ object_key: string; original_name: string; content_type: string }>();
  if (!row) return jsonError(c, "ไม่พบไฟล์หลักฐาน", 404);
  const object = await c.env.EVIDENCE_BUCKET.get(row.object_key);
  if (!object) return jsonError(c, "ไม่พบไฟล์ในพื้นที่จัดเก็บ", 404);
  await writeAudit(c.env, admin.id, "evidence_viewed", "evidence", c.req.param("id"));
  c.header("Content-Type", row.content_type);
  c.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
  c.header("Cache-Control", "private, no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(object.body);
});

app.get("/api/admin/audit", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    `SELECT a.action, a.entity_type, a.entity_id, a.details_json, a.created_at, u.email AS admin_email
     FROM admin_audit a JOIN users u ON u.id = a.admin_user_id ORDER BY a.created_at DESC LIMIT 200`,
  ).all();
  return c.json({ events: rows.results ?? [] });
});

app.post("/api/admin/articles", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = articleSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลบทความไม่ถูกต้อง");
  await c.env.DB.prepare(
    `INSERT INTO articles (id, slug, title, summary, category, body_markdown, is_published, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`,
  ).bind(crypto.randomUUID(), parsed.data.slug, parsed.data.title, parsed.data.summary, parsed.data.category,
    parsed.data.bodyMarkdown, parsed.data.isPublished ? 1 : 0, parsed.data.isPublished ? 1 : 0).run();
  await writeAudit(c.env, admin.id, "article_created", "article", parsed.data.slug);
  return c.json({ ok: true }, 201);
});

app.notFound((c) => c.json({ error: "ไม่พบ API ที่ร้องขอ" }, 404));
app.onError((error, c) => {
  console.error("CheckSure API error", error);
  return c.json({ error: "เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง" }, 500);
});

export default app;
