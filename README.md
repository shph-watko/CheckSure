# CheckSure

แพลตฟอร์มตรวจสอบและรายงานปัญหาการซื้อขายออนไลน์

## Planned stack
- React + TypeScript + Vite
- Cloudflare Workers
- Cloudflare D1
- Cloudflare R2 (private evidence bucket)
- Google OAuth sign-in only

## Project status
Repository initialized. Application source files, D1 migrations, and Cloudflare configuration are pending upload.

## Security notes
- Never commit OAuth client secrets, Cloudflare API tokens, or production environment files.
- Evidence objects must remain private in R2 and be served only through authorized Worker endpoints.
- Reports should be reviewed before public display; unverified allegations must not be presented as established facts.
