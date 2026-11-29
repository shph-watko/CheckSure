import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { decryptText, sha256Hex } from "./crypto";
import type { Env } from "./types";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  notificationId?: string;
  image?: string;
  kind?: string;
}

// Keep each send below the Workers Free subrequest budget. The in-app inbox is
// always delivered to every selected user; this ceiling only applies to the
// immediate Web Push fan-out in one request.
const MAX_PUSH_DELIVERIES_PER_REQUEST = 40;

export async function sendPushToUsers(
  env: Env,
  userIds: string[],
  payload: PushPayload,
): Promise<{ sent: number; failed: number; skipped: boolean; truncated: boolean }> {
  if (!env.VAPID_SUBJECT || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || userIds.length === 0) {
    return { sent: 0, failed: 0, skipped: true, truncated: false };
  }

  const uniqueUserIds = [...new Set(userIds)].slice(0, 1000);
  const placeholders = uniqueUserIds.map(() => "?").join(",");
  const result = await env.DB.prepare(
    `SELECT id, user_id, endpoint_ciphertext, p256dh_ciphertext, auth_ciphertext
     FROM push_subscriptions WHERE user_id IN (${placeholders})
     ORDER BY last_used_at DESC, created_at DESC`,
  ).bind(...uniqueUserIds).all<{
    id: string;
    user_id: string;
    endpoint_ciphertext: string;
    p256dh_ciphertext: string;
    auth_ciphertext: string;
  }>();

  const subscriptions = (result.results ?? []).slice(0, MAX_PUSH_DELIVERIES_PER_REQUEST);
  const truncated = (result.results?.length ?? 0) > subscriptions.length;
  const vapid: VapidKeys = {
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
  let sent = 0;
  let failed = 0;

  await Promise.all(subscriptions.map(async (row) => {
    try {
      const subscription: PushSubscription = {
        endpoint: await decryptText(env, row.endpoint_ciphertext),
        expirationTime: null,
        keys: {
          p256dh: await decryptText(env, row.p256dh_ciphertext),
          auth: await decryptText(env, row.auth_ciphertext),
        },
      };
      const request = await buildPushPayload({
        data: payload,
        options: { ttl: 3600, urgency: "high" },
      }, subscription, vapid);
      const response = await fetch(subscription.endpoint, request);
      if (response.status === 404 || response.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(row.id).run();
        failed += 1;
      } else if (response.ok) {
        sent += 1;
        await env.DB.prepare("UPDATE push_subscriptions SET last_used_at = datetime('now') WHERE id = ?").bind(row.id).run();
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }));

  return { sent, failed, skipped: false, truncated };
}

export async function savePushSubscription(
  env: Env,
  userId: string,
  subscription: PushSubscription,
  userAgent: string | null,
): Promise<void> {
  const endpoint = new URL(subscription.endpoint);
  if (endpoint.protocol !== "https:") throw new Error("Push endpoint ต้องใช้ HTTPS");
  const endpointHash = await sha256Hex(subscription.endpoint);
  const [endpointCiphertext, p256dhCiphertext, authCiphertext] = await Promise.all([
    import("./crypto").then(({ encryptText }) => encryptText(env, subscription.endpoint)),
    import("./crypto").then(({ encryptText }) => encryptText(env, subscription.keys.p256dh)),
    import("./crypto").then(({ encryptText }) => encryptText(env, subscription.keys.auth)),
  ]);
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint_hash, endpoint_ciphertext, p256dh_ciphertext, auth_ciphertext, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint_hash) DO UPDATE SET
       user_id = excluded.user_id,
       endpoint_ciphertext = excluded.endpoint_ciphertext,
       p256dh_ciphertext = excluded.p256dh_ciphertext,
       auth_ciphertext = excluded.auth_ciphertext,
       user_agent = excluded.user_agent,
       last_used_at = datetime('now')`,
  ).bind(crypto.randomUUID(), userId, endpointHash, endpointCiphertext, p256dhCiphertext, authCiphertext,
    userAgent?.slice(0, 300) ?? null).run();
}

export async function deletePushSubscription(env: Env, subscription: PushSubscription): Promise<void> {
  const endpointHash = await sha256Hex(subscription.endpoint);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint_hash = ?").bind(endpointHash).run();
}
