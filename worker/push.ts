import { buildPushPayload, type PushSubscription, type VapidKeys } from "@block65/webcrypto-web-push";
import { decryptText, encryptText, sha256Hex } from "./crypto";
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
const MAX_PUSH_DELIVERIES_PER_REQUEST = 15;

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
        data: { title: payload.title, body: payload.body, url: payload.url ?? null, notificationId: payload.notificationId ?? null, image: payload.image ?? null, kind: payload.kind ?? null },
        options: { ttl: 3600, urgency: "high" },
      }, subscription, vapid);
      const response = await fetch(subscription.endpoint, request);
      if (response.status === 404 || response.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(row.id).run();
        failed += 1;
      } else if (response.ok) {
        sent += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }));

  return { sent, failed, skipped: false, truncated };
}

export async function queueNotificationPush(env: Env, notificationId: string): Promise<number> {
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO notification_push_queue (id, notification_id, subscription_id)
     SELECT ? || ':' || ps.id, ?, ps.id
     FROM push_subscriptions ps
     JOIN notification_recipients nr ON nr.user_id = ps.user_id
     WHERE nr.notification_id = ?`,
  ).bind(notificationId, notificationId, notificationId).run();
  return Number(result.meta?.changes ?? 0);
}

export async function processPushQueue(env: Env): Promise<{ sent: number; retried: number; removed: number }> {
  if (!env.VAPID_SUBJECT || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return { sent: 0, retried: 0, removed: 0 };
  }

  const pending = await env.DB.prepare(
    `SELECT q.id AS job_id, ps.id AS subscription_id,
       ps.endpoint_ciphertext, ps.p256dh_ciphertext, ps.auth_ciphertext,
       n.id AS notification_id, n.title, n.body, n.url_path, n.notification_type
     FROM notification_push_queue q
     JOIN push_subscriptions ps ON ps.id = q.subscription_id
     JOIN notifications n ON n.id = q.notification_id
     WHERE q.status = 'pending' AND q.attempts < 5
     ORDER BY q.created_at ASC LIMIT 15`,
  ).all<{
    job_id: string;
    subscription_id: string;
    endpoint_ciphertext: string;
    p256dh_ciphertext: string;
    auth_ciphertext: string;
    notification_id: string;
    title: string;
    body: string;
    url_path: string | null;
    notification_type: string;
  }>();

  const rows = pending.results ?? [];
  if (!rows.length) return { sent: 0, retried: 0, removed: 0 };

  const vapid: VapidKeys = {
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
  let sent = 0;
  let retried = 0;
  let removed = 0;
  const updates: D1PreparedStatement[] = [];

  await Promise.all(rows.map(async (row) => {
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
        data: {
          title: row.title,
          body: row.body,
          url: row.url_path ?? "/notifications",
          notificationId: row.notification_id,
          kind: row.notification_type,
        },
        options: { ttl: 3600, urgency: "high" },
      }, subscription, vapid);
      const response = await fetch(subscription.endpoint, request);
      if (response.ok) {
        sent += 1;
        updates.push(env.DB.prepare(
          "UPDATE notification_push_queue SET status = 'sent', sent_at = datetime('now') WHERE id = ?",
        ).bind(row.job_id));
      } else if (response.status === 404 || response.status === 410) {
        removed += 1;
        updates.push(env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(row.subscription_id));
      } else {
        retried += 1;
        updates.push(env.DB.prepare(
          `UPDATE notification_push_queue SET attempts = attempts + 1,
           status = CASE WHEN attempts + 1 >= 5 THEN 'failed' ELSE 'pending' END,
           last_error = ? WHERE id = ?`,
        ).bind("Push service returned HTTP " + response.status, row.job_id));
      }
    } catch (error) {
      retried += 1;
      updates.push(env.DB.prepare(
        `UPDATE notification_push_queue SET attempts = attempts + 1,
         status = CASE WHEN attempts + 1 >= 5 THEN 'failed' ELSE 'pending' END,
         last_error = ? WHERE id = ?`,
      ).bind(error instanceof Error ? error.message.slice(0, 180) : "Push delivery failed", row.job_id));
    }
  }));

  if (updates.length) await env.DB.batch(updates);
  return { sent, retried, removed };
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
    encryptText(env, subscription.endpoint),
    encryptText(env, subscription.keys.p256dh),
    encryptText(env, subscription.keys.auth),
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

  // When a device renews its VAPID subscription, enqueue its recent unread
  // inbox items as well. This recovers notifications that were queued against
  // an expired/rotated subscription before the device re-registered.
  const stored = await env.DB.prepare(
    "SELECT id FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?",
  ).bind(endpointHash, userId).first<{ id: string }>();
  if (stored?.id) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO notification_push_queue (id, notification_id, subscription_id)
       SELECT n.id || ':' || ?, n.id, ?
       FROM notifications n
       JOIN notification_recipients nr ON nr.notification_id = n.id
       WHERE nr.user_id = ? AND nr.read_at IS NULL AND n.status = 'sent'
         AND n.created_at >= datetime('now', '-7 days')`,
    ).bind(stored.id, stored.id, userId).run();
  }
}

export async function deletePushSubscription(env: Env, userId: string, subscription: PushSubscription): Promise<void> {
  const endpointHash = await sha256Hex(subscription.endpoint);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?").bind(endpointHash, userId).run();
}
