export interface ApiError extends Error {
  status?: number;
}

// Set only for the GitHub Pages build. The Cloudflare Worker build keeps
// same-origin API requests by leaving VITE_API_BASE_URL unset.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: API_BASE_URL ? "include" : "same-origin",
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    const error = new Error(payload?.error ?? "ไม่สามารถดำเนินการได้") as ApiError;
    error.status = response.status;
    throw error;
  }
  return payload as T;
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  email_verified: number;
  isAdmin?: boolean;
}

export interface Report {
  public_id: string;
  subject_role: "seller" | "buyer";
  category: string;
  public_summary?: string | null;
  loss_amount?: number | null;
  occurred_on?: string | null;
  status?: string;
  created_at: string;
  masked_value?: string;
  report_count?: number;
  subject_type?: string;
}