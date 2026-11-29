import type { Env } from "./types";

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function randomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64Url(bytes);
}

export async function sha256Hex(value: string | ArrayBuffer | Uint8Array): Promise<string> {
  const input = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", input as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function digestSession(env: Env, token: string): Promise<string> {
  return sha256Hex(`${env.SESSION_SECRET}:${token}`);
}

export async function createPkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

export function normalizeSubject(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase("en-US").replace(/[\s-]+/g, "");
}

export async function createLookupHash(env: Env, subjectType: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SEARCH_HMAC_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${subjectType}:${normalizeSubject(value)}`));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const raw = fromBase64(env.ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error("ENCRYPTION_KEY must decode to exactly 32 bytes");
  return crypto.subtle.importKey("raw", raw as unknown as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptText(env: Env, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(env), encoder.encode(value));
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(encrypted))}`;
}

export async function decryptText(env: Env, value: string): Promise<string> {
  const [version, ivPart, dataPart] = value.split(".");
  if (version !== "v1" || !ivPart || !dataPart) throw new Error("Unsupported encrypted value");
  const padBase64 = (input: string) => { const normalized = input.replace(/-/g, "+").replace(/_/g, "/"); return normalized + "=".repeat((4 - normalized.length % 4) % 4); };
  const iv = fromBase64(padBase64(ivPart));
  const data = fromBase64(padBase64(dataPart));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as unknown as BufferSource }, await encryptionKey(env), data as unknown as BufferSource);
  return new TextDecoder().decode(plain);
}

export function maskSubject(type: string, value: string): string {
  const trimmed = value.trim();
  if (type === "bank_account" || type === "promptpay" || type === "phone") {
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length <= 4) return `••••${digits.slice(-2)}`;
    return `${digits.slice(0, 2)}${"•".repeat(Math.max(3, digits.length - 4))}${digits.slice(-2)}`;
  }
  if (type === "social_url" || type === "website") {
    try {
      const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
      return `${url.hostname}/•••`;
    } catch {
      return `${trimmed.slice(0, 2)}•••`;
    }
  }
  return trimmed.length <= 2 ? `${trimmed[0] ?? "•"}•` : `${trimmed.slice(0, 1)}${"•".repeat(Math.min(8, trimmed.length - 2))}${trimmed.slice(-1)}`;
}

export function isAdmin(env: Env, email: string): boolean {
  return env.ADMIN_EMAILS.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());
}