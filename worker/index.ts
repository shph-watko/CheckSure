import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { jwtVerify, createRemoteJWKSet } from "jose";
import { z } from "zod";
import type { Env, User, ReportRow } from "./types";
import { validateRichDocument } from "./rich-content";
import { deletePushSubscription, processPushQueue, queueNotificationPush, savePushSubscription } from "./push";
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
const reportDetailsSchema = z.object({
  platform: z.string().trim().max(100).optional().default(""),
  orderNumber: z.string().trim().max(120).optional().default(""),
  productName: z.string().trim().max(180).optional().default(""),
  productDescription: z.string().trim().max(1200).optional().default(""),
  listingUrl: z.string().trim().max(500).optional().default(""),
  contactChannel: z.string().trim().max(100).optional().default(""),
  contactName: z.string().trim().max(120).optional().default(""),
  paymentMethod: z.string().trim().max(100).optional().default(""),
  bankName: z.string().trim().max(120).optional().default(""),
  transferDate: z.string().trim().max(40).optional().default(""),
  shippingCompany: z.string().trim().max(100).optional().default(""),
  trackingNumber: z.string().trim().max(120).optional().default(""),
  contactAttempts: z.string().trim().max(2000).optional().default(""),
  responseSummary: z.string().trim().max(2000).optional().default(""),
  policeReportNumber: z.string().trim().max(100).optional().default(""),
  additionalNotes: z.string().trim().max(2000).optional().default(""),
});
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
    "แอบอ้างตัวตน / ใช้บัญชีผู้อื่น",
    "หลอกให้ลงทุน / รับสมัครงาน",
    "อื่น ๆ",
  ]),
  subjectType: z.enum(subjectTypes),
  subjectValue: z.string().trim().min(3).max(180),
  description: z.string().trim().min(30).max(5000),
  lossAmount: z.number().int().min(0).max(100000000).nullable().optional(),
  additionalDetails: reportDetailsSchema.optional(),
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

const apiApplicationSchema = z.object({
  organizationType: z.enum(["company", "store", "marketplace", "financial", "government", "nonprofit", "developer", "other"]),
  organizationName: z.string().trim().min(3).max(180),
  registrationNumber: z.string().trim().max(100).optional().default(""),
  websiteUrl: z.string().url().refine((v) => new URL(v).protocol === "https:"),
  contactName: z.string().trim().min(2).max(120),
  contactTitle: z.string().trim().min(2).max(120),
  contactEmail: z.string().trim().email().max(254),
  contactPhone: z.string().trim().min(8).max(30),
  purposeType: z.enum(["checkout", "marketplace", "risk_review", "internal_ops", "research", "other"]),
  useCase: z.string().trim().min(50).max(3000),
  integrationPlan: z.string().trim().min(30).max(2000),
  estimatedDailyRequests: z.number().int().min(1).max(1000000),
  allowedOrigin: z.string().url().nullable().refine((v) => v === null || (new URL(v).protocol === "https:" && new URL(v).origin === v)),
  allowedIps: z.array(z.union([z.ipv4(), z.ipv6()])).max(20),
  privacyPolicyUrl: z.string().url().refine((v) => new URL(v).protocol === "https:"),
  termsUrl: z.string().url().nullable().refine((v) => v === null || new URL(v).protocol === "https:"),
  retentionDays: z.number().int().min(0).max(365),
  hasAccessControls: z.literal(true),
  noSoleAutomatedDecision: z.literal(true),
  dataProtectionNotes: z.string().trim().min(30).max(2000),
});
const apiApplicantResponseSchema = z.object({ response: z.string().trim().min(30).max(2000) });
const apiApplicationReviewSchema = z.object({
  decision: z.enum(["approved", "rejected", "need_more_info"]),
  adminNote: z.string().trim().max(1500).optional().default(""),
  rateLimitPerMinute: z.number().int().min(1).max(600).default(30),
  dailyLimit: z.number().int().min(1).max(1000000).default(1000),
  expiresInDays: z.number().int().min(30).max(730).default(365),
});
const apiCheckSchema = z.object({
  subjectType: z.enum(subjectTypes),
  subjectValue: z.string().trim().min(3).max(180),
});

const articleSchema = z.object({
  slug: z.string().trim().min(3).max(100).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(5).max(180),
  summary: z.string().trim().min(10).max(300),
  category: z.string().trim().min(2).max(60),
  bodyJson: z.unknown(),
  isPublished: z.boolean(),
});
const announcementSchema = z.object({
  title: z.string().trim().min(5).max(180),
  summary: z.string().trim().max(300).default(""),
  bodyJson: z.unknown(),
  status: z.enum(["draft", "published", "archived"]),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  showOnHome: z.boolean().default(true),
});
const adminNotificationSchema = z.object({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(500),
  urlPath: z.string().trim().max(500).nullable().optional(),
  targetType: z.enum(["all", "selected"]),
  userIds: z.array(z.string().uuid()).max(250).default([]),
  imageMediaId: z.string().uuid().nullable().optional(),
});
const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().refine((value) => new URL(value).protocol === "https:"),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }),
});

function jsonError(c: Context<{ Bindings: Env }>, message: string, status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 503 = 400) {
  return c.json({ error: message }, status);
}

function cookieOptions(c: Context<{ Bindings: Env }>, maxAge: number) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    // GitHub Pages calls the Worker API cross-origin. None is required for
    // credentialed fetches; local HTTP development stays on Lax.
    sameSite: (new URL(c.req.url).protocol === "https:" ? "None" : "Lax") as "None" | "Lax",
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

async function createUserNotification(
  env: Env,
  userIds: string[],
  notification: { type: "report_status" | "appeal_status" | "custom" | "news" | "announcement"; title: string; body: string; urlPath?: string | null; imageMediaId?: string | null },
) {
  const uniqueIds = [...new Set(userIds)].slice(0, 1000);
  if (!uniqueIds.length) return { notificationId: null, recipients: 0, push: { sent: 0, failed: 0, skipped: true, truncated: false } };
  const id = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      `INSERT INTO notifications (id, notification_type, title, body, url_path, image_media_id, target_type, status, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, 'selected', 'sent', datetime('now'))`,
    ).bind(id, notification.type, notification.title, notification.body, notification.urlPath ?? null, notification.imageMediaId ?? null),
    ...uniqueIds.map((userId) => env.DB.prepare(
      "INSERT OR IGNORE INTO notification_recipients (notification_id, user_id) VALUES (?, ?)",
    ).bind(id, userId)),
  ];
  await env.DB.batch(statements);
  const queued = await queueNotificationPush(env, id);
  return { notificationId: id, recipients: uniqueIds.length, push: { queued } };
}

async function createBroadcastNotification(
  env: Env,
  notification: { type: "news" | "announcement"; title: string; body: string; urlPath: string; imageMediaId?: string | null },
) {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO notifications (id, notification_type, title, body, url_path, image_media_id, target_type, status, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, 'all', 'sent', datetime('now'))`,
    ).bind(id, notification.type, notification.title, notification.body, notification.urlPath, notification.imageMediaId ?? null),
    env.DB.prepare(
      "INSERT INTO notification_recipients (notification_id, user_id) SELECT ?, id FROM users",
    ).bind(id),
  ]);
  const queued = await queueNotificationPush(env, id);
  return { notificationId: id, push: { queued } };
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

function isAllowedEditorialFile(file: File, bytes: Uint8Array): boolean {
  if (isValidEvidenceFile(file, bytes)) return true;
  const type = file.type.toLowerCase();
  const officeTypes = new Set([
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]);
  if (officeTypes.has(type)) return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (type === "text/plain") return !bytes.slice(0, 512).some((byte) => byte === 0);
  return false;
}

async function syncContentMedia(
  env: Env,
  adminId: string,
  contentType: "article" | "announcement",
  contentId: string,
  mediaIds: string[],
) {
  const ids = [...new Set(mediaIds)].slice(0, 50);
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(",");
    const owned = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM editorial_media WHERE id IN (${placeholders})`,
    ).bind(...ids).first<{ count: number }>();
    if ((owned?.count ?? 0) !== ids.length) throw new Error("พบไฟล์แนบที่ไม่ถูกต้อง");
  }
  const statements = [
    env.DB.prepare("DELETE FROM content_media WHERE content_type = ? AND content_id = ?").bind(contentType, contentId),
    ...ids.map((mediaId) => env.DB.prepare(
      "INSERT OR IGNORE INTO content_media (id, media_id, content_type, content_id) VALUES (?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), mediaId, contentType, contentId)),
  ];
  await env.DB.batch(statements);
}

type ApiKeyAuthorization =
  | { ok: true; keyId: string; scopes: string[] }
  | { ok: false; status: 401 | 403 | 429; message: string };

async function authorizeApiKey(c: Context<{ Bindings: Env }>): Promise<ApiKeyAuthorization> {
  const authorization = c.req.header("Authorization") ?? "";
  const match = authorization.match(/^Bearer (cs_live_[A-Za-z0-9_-]{40,100})$/);
  if (!match) return { ok: false, status: 401, message: "ต้องส่ง API key ใน Authorization: Bearer" };
  const keyHash = await sha256Hex(match[1]);
  const row = await c.env.DB.prepare(
    `SELECT id, scopes_json, allowed_origin, allowed_ips_json, revoked_at, expires_at
     FROM api_keys WHERE key_hash = ?`,
  ).bind(keyHash).first<{
    id: string; scopes_json: string; allowed_origin: string | null; allowed_ips_json: string;
    revoked_at: string | null; expires_at: string;
  }>();
  if (!row || row.revoked_at || row.expires_at <= new Date().toISOString()) {
    return { ok: false, status: 401, message: "API key ไม่ถูกต้อง หมดอายุ หรือถูกเพิกถอนแล้ว" };
  }
  const origin = c.req.header("Origin");
  if (origin && row.allowed_origin && origin !== row.allowed_origin) {
    return { ok: false, status: 403, message: "Origin นี้ไม่ได้รับอนุญาตสำหรับ API key" };
  }
  let allowedIps: string[] = [];
  try { allowedIps = JSON.parse(row.allowed_ips_json) as string[]; } catch { allowedIps = []; }
  const clientIp = c.req.header("CF-Connecting-IP");
  if (allowedIps.length > 0 && (!clientIp || !allowedIps.includes(clientIp))) {
    return { ok: false, status: 403, message: "IP address นี้ไม่ได้รับอนุญาตสำหรับ API key" };
  }
  const used = await c.env.DB.prepare(
    `UPDATE api_keys SET
       minute_window = strftime('%Y-%m-%dT%H:%M', 'now'),
       minute_count = CASE WHEN minute_window = strftime('%Y-%m-%dT%H:%M', 'now') THEN minute_count + 1 ELSE 1 END,
       day_window = date('now'),
       day_count = CASE WHEN day_window = date('now') THEN day_count + 1 ELSE 1 END,
       last_used_at = datetime('now')
     WHERE id = ?
       AND revoked_at IS NULL
       AND expires_at > datetime('now')
       AND (minute_window <> strftime('%Y-%m-%dT%H:%M', 'now') OR minute_count < rate_limit_per_minute)
       AND (day_window <> date('now') OR day_count < daily_limit)
     RETURNING id, scopes_json`,
  ).bind(row.id).first<{ id: string; scopes_json: string }>();
  if (!used) return { ok: false, status: 429, message: "เกินโควตา API ต่อนาทีหรือรายวัน" };
  let scopes: string[] = [];
  try { scopes = JSON.parse(used.scopes_json) as string[]; } catch { scopes = []; }
  return { ok: true, keyId: used.id, scopes };
}

const PUBLIC_FRONTEND_ORIGINS = new Set(["https://shph-watko.github.io"]);

app.use("/api/*", async (c, next) => {
  const origin = c.req.header("Origin");
  const workerOrigin = c.env.APP_BASE_URL
    ? new URL(c.env.APP_BASE_URL).origin
    : new URL(c.req.url).origin;
  const originAllowed = Boolean(origin && (origin === workerOrigin || PUBLIC_FRONTEND_ORIGINS.has(origin)));

  // Explicit preflight handling for the static GitHub Pages frontend.
  if (c.req.method === "OPTIONS") {
    if (!originAllowed || !origin) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
      },
    });
  }

  if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method) && !c.req.path.startsWith("/api/v1/")) {
    if (!originAllowed) return jsonError(c, "คำขอนี้ไม่ผ่านการตรวจสอบแหล่งที่มา", 403);
  }

  await next();

  if (originAllowed && origin) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Access-Control-Allow-Credentials", "true");
    c.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    c.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    c.header("Vary", "Origin");
  }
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
      `INSERT INTO reports (id, public_id, reporter_user_id, subject_role, category, description_ciphertext, details_ciphertext, loss_amount, occurred_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(reportId, publicId, user.id, parsed.data.subjectRole, parsed.data.category, descriptionCiphertext,
      await encryptText(c.env, JSON.stringify(parsed.data.additionalDetails ?? {})),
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
    "SELECT slug, title, summary, category, published_at, body_json FROM articles WHERE is_published = 1 ORDER BY published_at DESC LIMIT 50",
  ).all();
  return c.json({ articles: rows.results ?? [] });
});

app.get("/api/knowledge/:slug", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT slug, title, summary, category, body_markdown, body_json, published_at FROM articles WHERE slug = ? AND is_published = 1",
  ).bind(c.req.param("slug")).first();
  if (!row) return jsonError(c, "ไม่พบบทความ", 404);
  return c.json({ article: row });
});

app.get("/api/announcements", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT id, title, summary, body_json, starts_at, ends_at, published_at
     FROM announcements
     WHERE status = 'published' AND show_on_home = 1
       AND (starts_at IS NULL OR datetime(starts_at) <= datetime('now'))
       AND (ends_at IS NULL OR datetime(ends_at) >= datetime('now'))
     ORDER BY published_at DESC LIMIT 10`,
  ).all();
  return c.json({ announcements: rows.results ?? [] });
});

app.get("/api/content/media/:id", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT id, object_key, original_name, content_type FROM editorial_media WHERE id = ?",
  ).bind(c.req.param("id")).first<{ id: string; object_key: string; original_name: string; content_type: string }>();
  if (!row) return jsonError(c, "ไม่พบไฟล์", 404);
  const admin = await requireAdmin(c);
  let allowed = Boolean(admin);
  let isPublicContent = false;
  if (!allowed) {
    const publicContent = await c.env.DB.prepare(
      `SELECT 1 AS ok FROM content_media cm
       LEFT JOIN articles a ON cm.content_type = 'article' AND a.id = cm.content_id
       LEFT JOIN announcements an ON cm.content_type = 'announcement' AND an.id = cm.content_id
       WHERE cm.media_id = ? AND (
         (cm.content_type = 'article' AND a.is_published = 1) OR
         (cm.content_type = 'announcement' AND an.status = 'published'
           AND (an.starts_at IS NULL OR an.starts_at <= datetime('now'))
           AND (an.ends_at IS NULL OR an.ends_at >= datetime('now')))
       ) LIMIT 1`,
    ).bind(row.id).first();
    if (publicContent) { allowed = true; isPublicContent = true; }
  }
  if (!allowed) {
    const user = await requireUser(c);
    if (user) {
      const notificationContent = await c.env.DB.prepare(
        `SELECT 1 AS ok FROM notifications n
         JOIN notification_recipients nr ON nr.notification_id = n.id
         WHERE n.image_media_id = ? AND nr.user_id = ? LIMIT 1`,
      ).bind(row.id, user.id).first();
      allowed = Boolean(notificationContent);
    }
  }
  if (!allowed) return jsonError(c, "ไม่มีสิทธิ์เข้าถึงไฟล์นี้", 403);
  const object = await c.env.EVIDENCE_BUCKET.get(row.object_key);
  if (!object) return jsonError(c, "ไม่พบไฟล์ในพื้นที่จัดเก็บ", 404);
  const inline = row.content_type.startsWith("image/") || row.content_type === "application/pdf";
  c.header("Content-Type", row.content_type);
  c.header("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
  c.header("Cache-Control", isPublicContent ? "public, max-age=300" : "private, no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
  return c.body(object.body);
});



app.get("/api/push/public-key", (c) => {
  if (!c.env.VAPID_PUBLIC_KEY) return jsonError(c, "ระบบยังไม่ได้ตั้งค่า Web Push", 503);
  return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY });
});

app.post("/api/me/push-subscriptions", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "ข้อมูล subscription ไม่ถูกต้อง"); }
  const parsed = pushSubscriptionSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูล subscription ไม่ถูกต้อง");
  try {
    await savePushSubscription(c.env, user.id, { ...parsed.data, expirationTime: parsed.data.expirationTime ?? null }, c.req.header("User-Agent") ?? null);
    return c.json({ ok: true });
  } catch (error) {
    return jsonError(c, error instanceof Error ? error.message : "บันทึกอุปกรณ์ไม่สำเร็จ");
  }
});

app.delete("/api/me/push-subscriptions", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "ข้อมูล subscription ไม่ถูกต้อง"); }
  const parsed = pushSubscriptionSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูล subscription ไม่ถูกต้อง");
  await deletePushSubscription(c.env, user.id, { ...parsed.data, expirationTime: parsed.data.expirationTime ?? null });
  return c.json({ ok: true });
});

app.post("/api/me/push-subscriptions/test", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  if (!c.env.VAPID_SUBJECT || !c.env.VAPID_PUBLIC_KEY || !c.env.VAPID_PRIVATE_KEY) {
    return jsonError(c, "ระบบยังตั้งค่า Web Push ไม่ครบ", 503);
  }
  const subscription = await c.env.DB.prepare(
    "SELECT id FROM push_subscriptions WHERE user_id = ? LIMIT 1",
  ).bind(user.id).first();
  if (!subscription) return jsonError(c, "อุปกรณ์นี้ยังไม่ได้สมัครรับการแจ้งเตือน กรุณากดเปิดการแจ้งเตือนก่อน", 409);

  const result = await createUserNotification(c.env, [user.id], {
    type: "custom",
    title: "ทดสอบการแจ้งเตือน CheckSure",
    body: "หากเห็นข้อความนี้ แสดงว่าอุปกรณ์ได้รับ Web Push จาก CheckSure แล้ว",
    urlPath: "/notifications",
  });
  const pushResult = await processPushQueue(c.env);
  const delivery = await c.env.DB.prepare(
    `SELECT
      (SELECT COUNT(*) FROM notification_push_queue WHERE notification_id = ? AND status = 'sent') AS sent,
      (SELECT COUNT(*) FROM notification_push_queue WHERE notification_id = ? AND status = 'pending') AS pending,
      (SELECT COUNT(*) FROM notification_push_queue WHERE notification_id = ? AND status = 'failed') AS failed,
      (SELECT last_error FROM notification_push_queue WHERE notification_id = ? AND last_error IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS last_error`,
  ).bind(result.notificationId, result.notificationId, result.notificationId, result.notificationId)
    .first<{ sent: number; pending: number; failed: number; last_error: string | null }>();
  const safeError = delivery?.last_error && /^Push service returned HTTP \d{3}$/.test(delivery.last_error)
    ? delivery.last_error : null;
  return c.json({
    ok: true,
    notificationId: result.notificationId,
    pushQueued: result.push.queued,
    pushSent: Number(delivery?.sent ?? 0),
    pushPending: Number(delivery?.pending ?? 0),
    pushFailed: Number(delivery?.failed ?? 0),
    pushRetried: Number(pushResult.retried ?? 0),
    pushError: safeError,
  }, 201);
});

app.get("/api/me/notifications", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const rows = await c.env.DB.prepare(
    `SELECT n.id, n.notification_type, n.title, n.body, n.url_path, n.image_media_id, n.created_at, nr.read_at
     FROM notification_recipients nr JOIN notifications n ON n.id = nr.notification_id
     WHERE nr.user_id = ? AND n.status = 'sent'
     ORDER BY n.created_at DESC LIMIT 100`,
  ).bind(user.id).all<{
    id: string; notification_type: string; title: string; body: string; url_path: string | null;
    image_media_id: string | null; created_at: string; read_at: string | null;
  }>();
  return c.json({ notifications: (rows.results ?? []).map((row) => ({
    id: row.id, notificationType: row.notification_type, title: row.title, body: row.body,
    urlPath: row.url_path, imageUrl: row.image_media_id ? `/api/content/media/${row.image_media_id}` : null,
    createdAt: row.created_at, readAt: row.read_at,
  })) });
});

app.patch("/api/me/notifications/:id/read", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  await c.env.DB.prepare(
    "UPDATE notification_recipients SET read_at = COALESCE(read_at, datetime('now')) WHERE notification_id = ? AND user_id = ?",
  ).bind(c.req.param("id"), user.id).run();
  return c.json({ ok: true });
});

/* Organization API access: applications, one-time key delivery, revocation and metered checks. */
app.post("/api/me/api-applications", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบด้วย Google ก่อนยื่นคำร้อง", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = apiApplicationSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: "กรุณาตรวจสอบข้อมูลคำร้อง", issues: parsed.error.issues }, 400);
  const pending = await c.env.DB.prepare(
    "SELECT id FROM api_applications WHERE user_id = ? AND status IN ('pending', 'need_more_info') LIMIT 1",
  ).bind(user.id).first();
  if (pending) return jsonError(c, "คุณมีคำร้อง API ที่กำลังรอการพิจารณาอยู่แล้ว", 409);
  const recent = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM api_applications WHERE user_id = ? AND created_at >= datetime('now', '-30 days')",
  ).bind(user.id).first<{ count: number }>();
  if ((recent?.count ?? 0) >= 3) return jsonError(c, "ส่งคำร้อง API ได้ไม่เกิน 3 ครั้งใน 30 วัน", 429);

  const d = parsed.data;
  const id = crypto.randomUUID();
  const publicId = makePublicId("AP");
  const [registrationCiphertext, contactEmailCiphertext, contactPhoneCiphertext] = await Promise.all([
    d.registrationNumber ? encryptText(c.env, d.registrationNumber) : Promise.resolve(null),
    encryptText(c.env, d.contactEmail),
    encryptText(c.env, d.contactPhone),
  ]);
  await c.env.DB.prepare(
    `INSERT INTO api_applications (
      id, public_id, user_id, organization_type, organization_name, registration_number_ciphertext,
      website_url, contact_name, contact_title, contact_email_ciphertext, contact_phone_ciphertext,
      purpose_type, use_case, integration_plan, estimated_daily_requests, requested_scopes_json,
      allowed_origin, allowed_ips_json, privacy_policy_url, terms_url, retention_days,
      has_access_controls, no_sole_automated_decision, data_protection_notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`,
  ).bind(
    id, publicId, user.id, d.organizationType, d.organizationName, registrationCiphertext, d.websiteUrl,
    d.contactName, d.contactTitle, contactEmailCiphertext, contactPhoneCiphertext, d.purposeType,
    d.useCase, d.integrationPlan, d.estimatedDailyRequests, JSON.stringify(["check:subjects"]),
    d.allowedOrigin, JSON.stringify(d.allowedIps), d.privacyPolicyUrl, d.termsUrl, d.retentionDays,
    d.dataProtectionNotes,
  ).run();
  return c.json({ ok: true, publicId, status: "pending", message: "รับคำร้องแล้ว ทีมงานจะตรวจสอบก่อนเปิดสิทธิ์ใช้งาน" }, 201);
});

app.get("/api/me/api-applications", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const rows = await c.env.DB.prepare(
    `SELECT a.public_id, a.organization_name, a.organization_type, a.status, a.admin_note, a.created_at,
       k.id AS api_key_id, k.key_prefix, k.secret_ciphertext, k.secret_reveal_claimed_at,
       k.rate_limit_per_minute, k.daily_limit, k.expires_at, k.revoked_at, k.last_used_at,
       a.applicant_response
     FROM api_applications a LEFT JOIN api_keys k ON k.application_id = a.id
     WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 20`,
  ).bind(user.id).all();
  return c.json({ applications: (rows.results ?? []).map((row: any) => ({
    publicId: row.public_id,
    organizationName: row.organization_name,
    organizationType: row.organization_type,
    status: row.status,
    adminNote: row.admin_note,
    applicantResponse: row.applicant_response,
    createdAt: row.created_at,
    key: row.api_key_id ? {
      id: row.api_key_id,
      prefix: row.key_prefix,
      canReveal: Boolean(row.secret_ciphertext) && !row.secret_reveal_claimed_at,
      rateLimitPerMinute: row.rate_limit_per_minute,
      dailyLimit: row.daily_limit,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      lastUsedAt: row.last_used_at,
    } : null,
  })) });
});

app.patch("/api/me/api-applications/:publicId/respond", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = apiApplicantResponseSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "คำชี้แจงเพิ่มเติมต้องมีความยาว 30–2,000 ตัวอักษร");
  const result = await c.env.DB.prepare(
    `UPDATE api_applications SET applicant_response = ?, status = 'pending', updated_at = datetime('now')
     WHERE public_id = ? AND user_id = ? AND status = 'need_more_info'`,
  ).bind(parsed.data.response, c.req.param("publicId"), user.id).run();
  if ((result.meta?.changes ?? 0) === 0) return jsonError(c, "ไม่พบคำร้องที่รอข้อมูลเพิ่มเติม", 409);
  return c.json({ ok: true, message: "ส่งข้อมูลเพิ่มเติมแล้ว คำร้องกลับเข้าสู่คิวตรวจสอบ" });
});

app.post("/api/me/api-keys/:id/reveal", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const claimed = await c.env.DB.prepare(
    `UPDATE api_keys SET secret_reveal_claimed_at = datetime('now')
     WHERE id = ? AND user_id = ? AND revoked_at IS NULL
       AND secret_ciphertext IS NOT NULL AND secret_reveal_claimed_at IS NULL
     RETURNING secret_ciphertext`,
  ).bind(c.req.param("id"), user.id).first<{ secret_ciphertext: string }>();
  if (!claimed) return jsonError(c, "ไม่พบ API key หรือรหัสนี้ถูกเปิดดูไปแล้ว", 409);
  const apiKey = await decryptText(c.env, claimed.secret_ciphertext);
  await c.env.DB.prepare("UPDATE api_keys SET secret_ciphertext = NULL WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), user.id).run();
  return c.json({ apiKey, warning: "แสดงรหัสนี้เพียงครั้งเดียว กรุณาบันทึกใน Secret Manager ของระบบคุณ" });
});

app.post("/api/me/api-keys/:id/revoke", async (c) => {
  const user = await requireUser(c);
  if (!user) return jsonError(c, "กรุณาเข้าสู่ระบบ", 401);
  const result = await c.env.DB.prepare(
    "UPDATE api_keys SET revoked_at = datetime('now'), secret_ciphertext = NULL WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  ).bind(c.req.param("id"), user.id).run();
  if ((result.meta?.changes ?? 0) === 0) return jsonError(c, "ไม่พบ API key ที่สามารถเพิกถอนได้", 404);
  return c.json({ ok: true, message: "เพิกถอน API key แล้ว" });
});

app.get("/api/admin/api-applications", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    `SELECT a.*, u.email AS applicant_email
     FROM api_applications a JOIN users u ON u.id = a.user_id
     WHERE a.status IN ('pending', 'need_more_info')
     ORDER BY a.created_at ASC LIMIT 100`,
  ).all<any>();
  const applications = await Promise.all((rows.results ?? []).map(async (row: any) => ({
    id: row.id,
    publicId: row.public_id,
    applicantEmail: row.applicant_email,
    organizationType: row.organization_type,
    organizationName: row.organization_name,
    registrationNumber: row.registration_number_ciphertext ? await decryptText(c.env, row.registration_number_ciphertext) : "",
    websiteUrl: row.website_url,
    contactName: row.contact_name,
    contactTitle: row.contact_title,
    contactEmail: await decryptText(c.env, row.contact_email_ciphertext),
    contactPhone: await decryptText(c.env, row.contact_phone_ciphertext),
    purposeType: row.purpose_type,
    useCase: row.use_case,
    integrationPlan: row.integration_plan,
    estimatedDailyRequests: row.estimated_daily_requests,
    requestedScopes: JSON.parse(row.requested_scopes_json),
    allowedOrigin: row.allowed_origin,
    allowedIps: JSON.parse(row.allowed_ips_json),
    privacyPolicyUrl: row.privacy_policy_url,
    termsUrl: row.terms_url,
    retentionDays: row.retention_days,
    hasAccessControls: Boolean(row.has_access_controls),
    noSoleAutomatedDecision: Boolean(row.no_sole_automated_decision),
    dataProtectionNotes: row.data_protection_notes,
    status: row.status,
    adminNote: row.admin_note,
    applicantResponse: row.applicant_response,
    createdAt: row.created_at,
  })));
  return c.json({ applications });
});

app.patch("/api/admin/api-applications/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = apiApplicationReviewSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลการอนุมัติ API ไม่ถูกต้อง");
  const appRow = await c.env.DB.prepare(
    "SELECT id, user_id, requested_scopes_json, allowed_origin, allowed_ips_json, status FROM api_applications WHERE id = ?",
  ).bind(c.req.param("id")).first<any>();
  if (!appRow || !["pending", "need_more_info"].includes(appRow.status)) {
    return jsonError(c, "ไม่พบคำร้องที่ยังรอการพิจารณา", 404);
  }
  if (parsed.data.decision === "approved") {
    const existing = await c.env.DB.prepare("SELECT id FROM api_keys WHERE application_id = ?")
      .bind(appRow.id).first();
    if (existing) return jsonError(c, "คำร้องนี้มี API key แล้ว", 409);
    const plainKey = `cs_live_${randomToken(32)}`;
    const keyId = crypto.randomUUID();
    const keyHash = await sha256Hex(plainKey);
    const secretCiphertext = await encryptText(c.env, plainKey);
    const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 86400000).toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO api_keys (
          id, application_id, user_id, key_prefix, key_hash, secret_ciphertext,
          scopes_json, allowed_origin, allowed_ips_json, rate_limit_per_minute, daily_limit, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        keyId, appRow.id, appRow.user_id, plainKey.slice(0, 16), keyHash, secretCiphertext,
        appRow.requested_scopes_json, appRow.allowed_origin, appRow.allowed_ips_json,
        parsed.data.rateLimitPerMinute, parsed.data.dailyLimit, expiresAt,
      ),
      c.env.DB.prepare(
        "UPDATE api_applications SET status = 'approved', admin_note = ?, reviewer_user_id = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ).bind(parsed.data.adminNote || null, admin.id, appRow.id),
    ]);
  } else {
    await c.env.DB.prepare(
      "UPDATE api_applications SET status = ?, admin_note = ?, reviewer_user_id = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    ).bind(parsed.data.decision, parsed.data.adminNote || null, admin.id, appRow.id).run();
  }
  await writeAudit(c.env, admin.id, `api_application_${parsed.data.decision}`, "api_application", appRow.id, {
    rateLimitPerMinute: parsed.data.decision === "approved" ? parsed.data.rateLimitPerMinute : null,
    dailyLimit: parsed.data.decision === "approved" ? parsed.data.dailyLimit : null,
  });
  return c.json({ ok: true, status: parsed.data.decision, keyCreated: parsed.data.decision === "approved" });
});

app.post("/api/v1/check", async (c) => {
  const auth = await authorizeApiKey(c);
  if (!auth.ok) return jsonError(c, auth.message, auth.status);
  if (!auth.scopes.includes("check:subjects")) return jsonError(c, "API key นี้ไม่มีสิทธิ์ check:subjects", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = apiCheckSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "กรุณาระบุ subjectType และ subjectValue ให้ถูกต้อง");
  const lookupHash = await createLookupHash(c.env, parsed.data.subjectType, parsed.data.subjectValue);
  const summary = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT r.id) AS count, MAX(r.created_at) AS last_reported_at
     FROM report_subjects s JOIN reports r ON r.id = s.report_id
     WHERE s.subject_type = ? AND s.lookup_hash = ? AND r.status = 'published'`,
  ).bind(parsed.data.subjectType, lookupHash).first<{ count: number; last_reported_at: string | null }>();
  return c.json({
    ok: true,
    query: { subjectType: parsed.data.subjectType, maskedValue: maskSubject(parsed.data.subjectType, parsed.data.subjectValue) },
    result: {
      status: (summary?.count ?? 0) > 0 ? "reported" : "no_published_reports",
      reportCount: summary?.count ?? 0,
      lastReportedAt: summary?.last_reported_at ?? null,
    },
    checkedAt: new Date().toISOString(),
    disclaimer: "ผลลัพธ์ครอบคลุมเฉพาะรายงานที่ผ่านการตรวจสอบและเผยแพร่แล้ว การไม่พบข้อมูลไม่ใช่การรับรองความปลอดภัย และไม่ควรใช้ผลลัพธ์นี้เป็นเหตุผลเดียวในการปฏิเสธบุคคล",
  });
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
    `SELECT r.id, r.public_id, r.subject_role, r.category, r.description_ciphertext, r.details_ciphertext, r.loss_amount, r.occurred_on,
      r.status, r.created_at, u.email AS reporter_email,
      s.subject_type, s.value_ciphertext, s.masked_value,
      (SELECT COUNT(*) FROM evidence_files e WHERE e.report_id = r.id) AS evidence_count,
      (SELECT json_group_array(json_object('id', e.id, 'originalName', e.original_name, 'contentType', e.content_type, 'byteSize', e.byte_size, 'createdAt', e.created_at))
       FROM evidence_files e WHERE e.report_id = r.id) AS evidence_json
     FROM reports r JOIN users u ON u.id = r.reporter_user_id
     LEFT JOIN report_subjects s ON s.report_id = r.id
     WHERE r.status = ? ORDER BY r.created_at ASC LIMIT 100`,
  ).bind(status).all<{
    id: string; public_id: string; subject_role: string; category: string; description_ciphertext: string; details_ciphertext: string | null; evidence_json: string;
    loss_amount: number | null; occurred_on: string | null; status: string; created_at: string; reporter_email: string;
    subject_type: string; value_ciphertext: string; masked_value: string; evidence_count: number;
  }>();
  const reports = await Promise.all((rows.results ?? []).map(async (row) => ({
    id: row.id,
    publicId: row.public_id,
    subjectRole: row.subject_role,
    category: row.category,
    description: await decryptText(c.env, row.description_ciphertext),
    additionalDetails: row.details_ciphertext ? JSON.parse(await decryptText(c.env, row.details_ciphertext)) : {},
    evidence: (() => { try { return JSON.parse(row.evidence_json || "[]"); } catch { return []; } })(),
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
  const report = await c.env.DB.prepare("SELECT id, reporter_user_id, public_id FROM reports WHERE id = ?")
    .bind(c.req.param("id")).first<{ id: string; reporter_user_id: string; public_id: string }>();
  if (!report) return jsonError(c, "ไม่พบรายงาน", 404);
  await c.env.DB.prepare(
    `UPDATE reports SET status = ?, public_summary = ?, moderation_note = ?, moderator_user_id = ?,
     moderated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
  ).bind(parsed.data.status, parsed.data.status === "published" ? parsed.data.publicSummary : null,
    parsed.data.moderationNote ?? null, admin.id, c.req.param("id")).run();
  await writeAudit(c.env, admin.id, `report_${parsed.data.status}`, "report", c.req.param("id"), { status: parsed.data.status });
  await createUserNotification(c.env, [report.reporter_user_id], {
    type: "report_status",
    title: parsed.data.status === "published" ? "รายงานได้รับการอนุมัติ" : "ผลการพิจารณารายงาน",
    body: parsed.data.status === "published"
      ? `รายงาน ${report.public_id} ผ่านการตรวจสอบและเผยแพร่แล้ว`
      : `รายงาน ${report.public_id} ไม่ได้รับการอนุมัติให้เผยแพร่`,
    urlPath: "/account",
  });
  c.executionCtx.waitUntil(processPushQueue(c.env));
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
  const appeal = await c.env.DB.prepare("SELECT id, report_id, appellant_user_id, public_id FROM appeals WHERE id = ?")
    .bind(c.req.param("id")).first<{ id: string; report_id: string; appellant_user_id: string; public_id: string }>();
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
  await createUserNotification(c.env, [appeal.appellant_user_id], {
    type: "appeal_status",
    title: "อัปเดตผลคำชี้แจง / อุทธรณ์",
    body: parsed.data.status === "accepted" ? "คำอุทธรณ์ได้รับการยอมรับแล้ว"
      : parsed.data.status === "rejected" ? "คำอุทธรณ์ไม่ได้รับการยอมรับ" : "ทีมงานขอข้อมูลเพิ่มเติมสำหรับคำอุทธรณ์",
    urlPath: "/account",
  });
  c.executionCtx.waitUntil(processPushQueue(c.env));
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
  const inlineType = ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(row.content_type);
  c.header("Content-Disposition", `${inlineType ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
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

app.post("/api/admin/media", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(c, "กรุณาเลือกไฟล์");
  if (!file.size || file.size > 10 * 1024 * 1024) return jsonError(c, "ไฟล์ต้องมีขนาดไม่เกิน 10 MB", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isAllowedEditorialFile(file, bytes)) return jsonError(c, "รองรับเฉพาะ JPG, PNG, WebP, PDF, DOCX, XLSX, PPTX และ TXT", 415);
  const safeName = file.name.replace(/[^\wก-๙.-]/g, "_").slice(0, 120) || "attachment";
  const id = crypto.randomUUID();
  const objectKey = `editorial/${id}`;
  const digest = await sha256Hex(bytes);
  await c.env.EVIDENCE_BUCKET.put(objectKey, bytes, {
    httpMetadata: { contentType: file.type || "application/octet-stream" },
    customMetadata: { mediaId: id, uploadedBy: admin.id, originalName: safeName },
  });
  await c.env.DB.prepare(
    `INSERT INTO editorial_media (id, object_key, original_name, content_type, byte_size, sha256, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, objectKey, safeName, file.type || "application/octet-stream", file.size, digest, admin.id).run();
  await writeAudit(c.env, admin.id, "editorial_media_uploaded", "media", id, { contentType: file.type, size: file.size });
  return c.json({ media: { id, url: `/api/content/media/${id}`, originalName: safeName, contentType: file.type } }, 201);
});

app.get("/api/admin/users", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const q = (c.req.query("q") ?? "").trim().slice(0, 120);
  const like = `%${q}%`;
  const rows = await c.env.DB.prepare(
    `SELECT id, email, display_name, created_at FROM users
     WHERE (? = '' OR email LIKE ? OR display_name LIKE ?)
     ORDER BY display_name COLLATE NOCASE LIMIT 300`,
  ).bind(q, like, like).all();
  return c.json({ users: rows.results ?? [] });
});

app.get("/api/admin/push/status", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const [subscriptions, pending, sent, failed] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM push_subscriptions").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM notification_push_queue WHERE status = 'pending'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM notification_push_queue WHERE status = 'sent'").first<{ count: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS count FROM notification_push_queue WHERE status = 'failed'").first<{ count: number }>(),
  ]);
  return c.json({
    vapidConfigured: Boolean(c.env.VAPID_SUBJECT && c.env.VAPID_PUBLIC_KEY && c.env.VAPID_PRIVATE_KEY),
    subscribedDevices: Number(subscriptions?.count ?? 0),
    pending: Number(pending?.count ?? 0),
    sent: Number(sent?.count ?? 0),
    failed: Number(failed?.count ?? 0),
  });
});

app.post("/api/admin/notifications/:id/retry", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const id = c.req.param("id");
  const notification = await c.env.DB.prepare(
    "SELECT id FROM notifications WHERE id = ? AND status = 'sent'",
  ).bind(id).first<{ id: string }>();
  if (!notification) return jsonError(c, "ไม่พบการแจ้งเตือน", 404);

  await c.env.DB.prepare(
    "UPDATE notification_push_queue SET status = 'pending', attempts = 0, last_error = NULL, sent_at = NULL WHERE notification_id = ? AND status = 'failed'",
  ).bind(id).run();
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO notification_push_queue (id, notification_id, subscription_id)
     SELECT ? || ':' || ps.id, ?, ps.id
     FROM push_subscriptions ps
     JOIN notification_recipients nr ON nr.user_id = ps.user_id
     WHERE nr.notification_id = ?`,
  ).bind(id, id, id).run();
  const stats = await c.env.DB.prepare(
    `SELECT
      (SELECT COUNT(*) FROM notification_push_queue WHERE notification_id = ? AND status = 'pending') AS pending,
      (SELECT COUNT(*) FROM notification_push_queue WHERE notification_id = ? AND status = 'failed') AS failed`,
  ).bind(id, id).first<{ pending: number; failed: number }>();
  if (Number(stats?.pending ?? 0) > 0) c.executionCtx.waitUntil(processPushQueue(c.env));
  await writeAudit(c.env, admin.id, "notification_push_retried", "notification", id, {
    pending: Number(stats?.pending ?? 0),
    failed: Number(stats?.failed ?? 0),
  });
  return c.json({
    ok: true,
    pending: Number(stats?.pending ?? 0),
    failed: Number(stats?.failed ?? 0),
    message: Number(stats?.pending ?? 0) > 0
      ? "เข้าคิวส่ง Push ใหม่แล้ว"
      : "ไม่พบอุปกรณ์ที่พร้อมรับ Push สำหรับรายการนี้",
  });
});

app.get("/api/admin/notifications", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    `SELECT n.id, n.notification_type, n.title, n.body, n.url_path, n.target_type, n.sent_at, n.created_at,
      n.image_media_id,
      (SELECT COUNT(*) FROM notification_recipients nr WHERE nr.notification_id = n.id) AS recipient_count,
      (SELECT COUNT(*) FROM notification_push_queue q WHERE q.notification_id = n.id) AS push_total,
      (SELECT COUNT(*) FROM notification_push_queue q WHERE q.notification_id = n.id AND q.status = 'sent') AS push_sent,
      (SELECT COUNT(*) FROM notification_push_queue q WHERE q.notification_id = n.id AND q.status = 'pending') AS push_pending,
      (SELECT COUNT(*) FROM notification_push_queue q WHERE q.notification_id = n.id AND q.status = 'failed') AS push_failed
     FROM notifications n ORDER BY n.created_at DESC LIMIT 50`,
  ).all();
  return c.json({ notifications: rows.results ?? [] });
});

app.post("/api/admin/notifications", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = adminNotificationSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลแจ้งเตือนไม่ถูกต้อง");
  if (parsed.data.targetType === "selected" && parsed.data.userIds.length === 0) return jsonError(c, "กรุณาเลือกผู้รับอย่างน้อยหนึ่งคน");
  if (parsed.data.urlPath && !parsed.data.urlPath.startsWith("/")) return jsonError(c, "ลิงก์แจ้งเตือนต้องเป็น path ภายในเว็บไซต์");
  if (parsed.data.imageMediaId) {
    const image = await c.env.DB.prepare("SELECT id FROM editorial_media WHERE id = ?").bind(parsed.data.imageMediaId).first();
    if (!image) return jsonError(c, "ไม่พบรูปภาพประกอบการแจ้งเตือน", 404);
  }

  const notificationId = crypto.randomUUID();
  let recipients: string[] = [];
  if (parsed.data.targetType === "all") {
    const users = await c.env.DB.prepare("SELECT id FROM users ORDER BY created_at ASC").all<{ id: string }>();
    recipients = (users.results ?? []).map((row) => row.id);
  } else {
    const placeholders = parsed.data.userIds.map(() => "?").join(",");
    const users = await c.env.DB.prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
      .bind(...parsed.data.userIds).all<{ id: string }>();
    recipients = (users.results ?? []).map((row) => row.id);
    if (recipients.length !== parsed.data.userIds.length) return jsonError(c, "รายชื่อผู้รับบางรายการไม่ถูกต้อง");
  }
  if (recipients.length > 5000) return jsonError(c, "จำนวนผู้รับเกินขีดจำกัด กรุณาแบ่งส่งเป็นกลุ่ม", 413);

  const insertRecipients = parsed.data.targetType === "all"
    ? c.env.DB.prepare("INSERT INTO notification_recipients (notification_id, user_id) SELECT ?, id FROM users").bind(notificationId)
    : null;
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO notifications (id, notification_type, title, body, url_path, image_media_id, target_type, status, created_by, sent_at)
       VALUES (?, 'custom', ?, ?, ?, ?, ?, 'sent', ?, datetime('now'))`,
    ).bind(notificationId, parsed.data.title, parsed.data.body, parsed.data.urlPath ?? null,
      parsed.data.imageMediaId ?? null, parsed.data.targetType, admin.id),
    ...(insertRecipients ? [insertRecipients] : recipients.map((userId) =>
      c.env.DB.prepare("INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)").bind(notificationId, userId))),
  ];
  await c.env.DB.batch(statements);
  const queued = await queueNotificationPush(c.env, notificationId);
  c.executionCtx.waitUntil(processPushQueue(c.env));
  if (parsed.data.imageMediaId) {
    // The media route checks the recipient row before serving targeted notification images.
  }
  await writeAudit(c.env, admin.id, "notification_sent", "notification", notificationId, {
    targetType: parsed.data.targetType, recipientCount: recipients.length, pushQueued: queued,
  });
  return c.json({ ok: true, notificationId, recipientCount: recipients.length, push: { queued } }, 201);
});

app.get("/api/admin/articles", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    "SELECT id, slug, title, summary, category, body_json, body_markdown, is_published, published_at, updated_at FROM articles ORDER BY updated_at DESC LIMIT 200",
  ).all();
  return c.json({ articles: rows.results ?? [] });
});

app.post("/api/admin/articles", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = articleSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลบทความไม่ถูกต้อง");
  const rich = validateRichDocument(parsed.data.bodyJson);
  if (!rich) return jsonError(c, "เนื้อหาบทความไม่ถูกต้องหรือยาวเกินกำหนด");
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO articles (id, slug, title, summary, category, body_markdown, body_json, is_published, published_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`,
  ).bind(id, parsed.data.slug, parsed.data.title, parsed.data.summary, parsed.data.category,
    JSON.stringify(rich.document), parsed.data.isPublished ? 1 : 0, parsed.data.isPublished ? 1 : 0).run();
  await syncContentMedia(c.env, admin.id, "article", id, rich.mediaIds);
  await writeAudit(c.env, admin.id, "article_created", "article", id, { slug: parsed.data.slug, published: parsed.data.isPublished });
  if (parsed.data.isPublished) {
    await createBroadcastNotification(c.env, {
      type: "news", title: "ข่าวสารใหม่: " + parsed.data.title,
      body: parsed.data.summary, urlPath: "/knowledge/" + parsed.data.slug,
      imageMediaId: rich.mediaIds[0] ?? null,
    });
    c.executionCtx.waitUntil(processPushQueue(c.env));
  }
  return c.json({ ok: true, id }, 201);
});

app.patch("/api/admin/articles/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = articleSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลบทความไม่ถูกต้อง");
  const rich = validateRichDocument(parsed.data.bodyJson);
  if (!rich) return jsonError(c, "เนื้อหาบทความไม่ถูกต้องหรือยาวเกินกำหนด");
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT id, is_published, title FROM articles WHERE id = ?").bind(id).first<{ id: string; is_published: number; title: string }>();
  if (!existing) return jsonError(c, "ไม่พบบทความ", 404);
  await c.env.DB.prepare(
    `UPDATE articles SET slug = ?, title = ?, summary = ?, category = ?, body_json = ?, is_published = ?,
     published_at = CASE WHEN ? = 1 THEN COALESCE(published_at, datetime('now')) ELSE NULL END,
     updated_at = datetime('now') WHERE id = ?`,
  ).bind(parsed.data.slug, parsed.data.title, parsed.data.summary, parsed.data.category,
    JSON.stringify(rich.document), parsed.data.isPublished ? 1 : 0, parsed.data.isPublished ? 1 : 0, id).run();
  await syncContentMedia(c.env, admin.id, "article", id, rich.mediaIds);
  await writeAudit(c.env, admin.id, "article_updated", "article", id, { published: parsed.data.isPublished });
  if (parsed.data.isPublished && existing.is_published !== 1) {
    await createBroadcastNotification(c.env, {
      type: "news", title: "ข่าวสารใหม่: " + parsed.data.title,
      body: parsed.data.summary, urlPath: "/knowledge/" + parsed.data.slug,
      imageMediaId: rich.mediaIds[0] ?? null,
    });
  }
  return c.json({ ok: true });
});

app.delete("/api/admin/articles/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM articles WHERE id = ?").bind(id).run();
  await c.env.DB.prepare("DELETE FROM content_media WHERE content_type = 'article' AND content_id = ?").bind(id).run();
  await writeAudit(c.env, admin.id, "article_deleted", "article", id);
  return c.json({ ok: true });
});

app.get("/api/admin/announcements", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const rows = await c.env.DB.prepare(
    "SELECT id, title, summary, body_json, status, starts_at, ends_at, show_on_home, published_at, updated_at FROM announcements ORDER BY updated_at DESC LIMIT 200",
  ).all();
  return c.json({ announcements: rows.results ?? [] });
});

app.post("/api/admin/announcements", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = announcementSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลประกาศไม่ถูกต้อง");
  const rich = validateRichDocument(parsed.data.bodyJson);
  if (!rich) return jsonError(c, "เนื้อหาประกาศไม่ถูกต้อง");
  if (parsed.data.startsAt && parsed.data.endsAt && parsed.data.endsAt <= parsed.data.startsAt) return jsonError(c, "วันสิ้นสุดต้องอยู่หลังวันเริ่มแสดง");
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO announcements (id, title, summary, body_json, status, starts_at, ends_at, show_on_home, created_by, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)`,
  ).bind(id, parsed.data.title, parsed.data.summary, JSON.stringify(rich.document), parsed.data.status,
    parsed.data.startsAt ?? null, parsed.data.endsAt ?? null, parsed.data.showOnHome ? 1 : 0,
    admin.id, parsed.data.status).run();
  await syncContentMedia(c.env, admin.id, "announcement", id, rich.mediaIds);
  await writeAudit(c.env, admin.id, "announcement_created", "announcement", id, { status: parsed.data.status });
  if (parsed.data.status === "published" && (!parsed.data.startsAt || parsed.data.startsAt <= new Date().toISOString())) {
    await createBroadcastNotification(c.env, {
      type: "announcement", title: "ประกาศใหม่: " + parsed.data.title,
      body: parsed.data.summary || "มีประกาศใหม่จาก CheckSure",
      urlPath: "/", imageMediaId: rich.mediaIds[0] ?? null,
    });
    c.executionCtx.waitUntil(processPushQueue(c.env));
  }
  return c.json({ ok: true, id }, 201);
});

app.patch("/api/admin/announcements/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  let body: unknown;
  try { body = await c.req.json(); } catch { return jsonError(c, "รูปแบบข้อมูลไม่ถูกต้อง"); }
  const parsed = announcementSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, "ข้อมูลประกาศไม่ถูกต้อง");
  const rich = validateRichDocument(parsed.data.bodyJson);
  if (!rich) return jsonError(c, "เนื้อหาประกาศไม่ถูกต้อง");
  if (parsed.data.startsAt && parsed.data.endsAt && parsed.data.endsAt <= parsed.data.startsAt) return jsonError(c, "วันสิ้นสุดต้องอยู่หลังวันเริ่มแสดง");
  const id = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id, status, title FROM announcements WHERE id = ?").bind(id).first<{ id: string; status: string; title: string }>();
  if (!exists) return jsonError(c, "ไม่พบประกาศ", 404);
  await c.env.DB.prepare(
    `UPDATE announcements SET title = ?, summary = ?, body_json = ?, status = ?, starts_at = ?, ends_at = ?,
     show_on_home = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, datetime('now')) ELSE NULL END,
     updated_at = datetime('now') WHERE id = ?`,
  ).bind(parsed.data.title, parsed.data.summary, JSON.stringify(rich.document), parsed.data.status,
    parsed.data.startsAt ?? null, parsed.data.endsAt ?? null, parsed.data.showOnHome ? 1 : 0, parsed.data.status, id).run();
  await syncContentMedia(c.env, admin.id, "announcement", id, rich.mediaIds);
  await writeAudit(c.env, admin.id, "announcement_updated", "announcement", id, { status: parsed.data.status });
  if (parsed.data.status === "published" && exists.status !== "published" && (!parsed.data.startsAt || parsed.data.startsAt <= new Date().toISOString())) {
    await createBroadcastNotification(c.env, {
      type: "announcement", title: "ประกาศใหม่: " + parsed.data.title,
      body: parsed.data.summary || "มีประกาศใหม่จาก CheckSure",
      urlPath: "/", imageMediaId: rich.mediaIds[0] ?? null,
    });
  }
  return c.json({ ok: true });
});

app.delete("/api/admin/announcements/:id", async (c) => {
  const admin = await requireAdmin(c);
  if (!admin) return jsonError(c, "ไม่มีสิทธิ์ใช้งานส่วนผู้ดูแล", 403);
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM announcements WHERE id = ?").bind(id).run();
  await c.env.DB.prepare("DELETE FROM content_media WHERE content_type = 'announcement' AND content_id = ?").bind(id).run();
  await writeAudit(c.env, admin.id, "announcement_deleted", "announcement", id);
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: "ไม่พบ API ที่ร้องขอ" }, 404));
app.onError((error, c) => {
  console.error("CheckSure API error", error);
  return c.json({ error: "เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง" }, 500);
});

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext) {
    context.waitUntil(processPushQueue(env));
  },
};
