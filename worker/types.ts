/// <reference types="@cloudflare/workers-types" />

export interface Env {
  DB: D1Database;
  EVIDENCE_BUCKET: R2Bucket;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  APP_BASE_URL: string;
  SESSION_SECRET: string;
  ENCRYPTION_KEY: string;
  SEARCH_HMAC_SECRET: string;
  ADMIN_EMAILS: string;
  VAPID_SUBJECT?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  email_verified: number;
}

export interface OAuthState {
  nonce: string;
  code_verifier: string;
  expires_at: number;
}

export interface ReportRow {
  id: string;
  public_id: string;
  subject_role: "seller" | "buyer";
  category: string;
  public_summary: string | null;
  loss_amount: number | null;
  occurred_on: string | null;
  status: string;
  created_at: string;
  masked_value?: string;
}