# CheckSure — เช็กชัวร์ ก่อนซื้อ ก่อนขาย

Modern Thai-language trust & reporting portal for online transactions.

## Stack

- React + TypeScript + Vite
- Cloudflare Workers for the API and application runtime
- Cloudflare D1 (SQLite) for relational data
- Cloudflare R2 for private evidence files
- Google OAuth 2.0 only; no local username/password authentication
- TH Sarabun PSK, Font Awesome icons, SweetAlert2 centered dialogs, Tiptap rich-text editor

## Included in this starter

- Responsive dashboard and navigation
- Public exact-match search for published reports
- Public report database with buyer/seller filters
- Google-only sign-in flow with state, nonce, PKCE and server-side session cookies
- Report submission, rate limit, masked public identifiers and pending moderation status
- Private evidence uploads to an R2 bucket (JPG, PNG, WebP, PDF; 8 MB per file)
- User account page with own reports, appeals and saved watchlist identifiers
- Appeal flow that temporarily hides the disputed report while it is reviewed
- Expanded incident reporting form with encrypted transaction details and multiple evidence attachments
- Admin moderation view with private image/PDF previews served through authorization-checked routes
- Knowledge articles and homepage announcements managed with a Tiptap rich-text editor (formatting, headings, font sizes/families, alignment, lists, tables, images and file links)
- Admin notification composer for all members or selected members, with optional image attachments
- Member notification inbox and device-level Web Push subscriptions
- Durable per-device Web Push queue drained by a Worker Cron trigger
- D1 schema migrations and Cloudflare bindings configuration

This is an actively developed service foundation, not a finished, legally reviewed production service. Complete real-world end-to-end testing, malware scanning, retention/deletion workflows, and independent security review before public launch.

## Requirements

- Node.js version supported by the current Wrangler release
- A Cloudflare account with Workers, D1 and R2 access
- A Google Cloud project with an OAuth 2.0 Web application client
- GitHub repository (connect it to Cloudflare Workers Builds for automatic deployments)

## 1. Install and configure

```bash
npm install
cp .dev.vars.example .dev.vars
```

Update `.dev.vars` with local development values. Never commit `.dev.vars` or production secrets.

Generate separate random secrets:

```bash
openssl rand -base64 32   # ENCRYPTION_KEY (must decode to exactly 32 bytes)
openssl rand -hex 32      # SESSION_SECRET
openssl rand -hex 32      # SEARCH_HMAC_SECRET
```

## 2. Create Cloudflare resources

```bash
npx wrangler d1 create checksure-db
npx wrangler r2 bucket create checksure-evidence
```

Copy the D1 database ID returned by Wrangler into `wrangler.jsonc` in place of `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

Apply the schema locally and remotely:

```bash
npm run db:migrate:local
npm run db:migrate:remote
```

R2 bucket must remain private. Do not enable a public bucket URL for evidence files.

## 3. Configure Google OAuth

In Google Cloud Console:

1. Configure the OAuth consent screen and add the required application information.
2. Create an OAuth Client ID with application type **Web application**.
3. Add the local callback URI: `http://localhost:5173/api/auth/callback`.
4. Add the production callback URI: `https://YOUR_DOMAIN/api/auth/callback`.
5. Copy the Client ID and Client Secret into `.dev.vars` locally and into Cloudflare Worker secrets in production.

The app requests only `openid email profile`. OAuth callback validation checks `state`, nonce, PKCE, token audience/issuer and Google's verified email claim. The app does not request Google Drive, Gmail or other Google data scopes.

## 4. Run locally

```bash
npm run dev
```

For local D1 and R2 development, configure the bindings in `wrangler.jsonc` and use Wrangler's local resource emulation. The local D1 migration command must be run before testing API routes.

## 5. Set production secrets

Use Wrangler or Cloudflare Dashboard to store secrets (do not put production values in `wrangler.jsonc`):

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put APP_BASE_URL
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put SEARCH_HMAC_SECRET
npx wrangler secret put ADMIN_EMAILS
```

`APP_BASE_URL` must be the canonical HTTPS origin, without a trailing slash. `ADMIN_EMAILS` is a comma-separated allowlist of administrator Google email addresses.


## 6.1. Enable Web Push delivery

In addition to the Worker secrets above, create an application-server VAPID key pair locally:

```bash
npm run vapid:generate
```

The command prints three values. Store them as **Worker Secrets** for the production `checksure` Worker:

- `VAPID_SUBJECT` — a `mailto:` contact address for the service operator
- `VAPID_PUBLIC_KEY` — the public application-server key
- `VAPID_PRIVATE_KEY` — the private signing key; keep it secret and never commit it

After the secrets are saved, deploy the Worker again. The `* * * * *` Cron trigger drains the durable push queue in small batches. Users must enable notifications from their signed-in account on each device/browser. The in-app inbox works independently of Web Push permission.

## 7. Deploy

```bash
npm run deploy
```

For GitHub-based continuous deployment, connect this repository to Cloudflare Workers Builds, select the production branch, and use `npm run deploy` as the deploy command. Configure the D1 and R2 bindings and all Worker secrets in the Cloudflare dashboard for the same Worker environment.

## Data protection and moderation design

- Reports are created as `pending`; no report is public immediately after submission.
- Public search is exact-match only and returns only approved/published report rows.
- Target identifiers are encrypted with AES-GCM at rest. A keyed HMAC index is used for exact-match lookup; raw identifiers are not indexed in plaintext.
- Descriptions and appeal explanations are encrypted at rest. Admin review endpoints decrypt them only after administrator authorization.
- Public summaries are entered by an administrator after redaction; submitted descriptions are never copied automatically to public pages.
- Evidence files are stored in a private R2 bucket and downloaded only through an administrator-authorized Worker endpoint. Editorial media is served only to administrators, recipients, or readers of published content.
- Session cookies are HttpOnly, SameSite=Lax, Secure on HTTPS, and stored in D1 as hashes rather than raw bearer tokens.
- Mutating API requests require an allowlisted `Origin` header; the GitHub Pages frontend is explicitly allowlisted for credentialed Worker API requests.

Before production, implement explicit retention/deletion workflows, data-subject request handling, malware scanning and stricter file/content review, alert delivery, staff roles, abuse reporting, backup/restore tests, rate limiting at the edge, and an independent security review.

## Important legal/product note

CheckSure is an information and dispute-review service, not a court or law-enforcement authority. A report is an allegation until reviewed. Keep evidence private, disclose only a carefully reviewed public summary, offer a clear response/appeal path, and obtain Thai legal advice about PDPA, defamation, intermediary liability, and evidence-retention obligations before launch.