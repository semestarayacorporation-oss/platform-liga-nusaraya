# Platform Liga Nusaraya

Scaffold awal backend **Cloudflare Workers** dengan arsitektur **Dual D1** untuk memisahkan data publik dan data privat secara ketat:

| Database | Binding | Akses Route | Isi |
| --- | --- | --- | --- |
| `liga_public_db` | `PUBLIC_DB` | `/api/public/*` | Data publik non-PII (wilayah, status profil, kontribusi, dukungan/sanggahan, skor, kampanye) |
| `liga_private_db` | `PRIVATE_DB` | `/api/admin/*` (wajib JWT `role: "admin"`) | Akun dengan hash email/WA, order verifikasi, ledger keuangan, wallet & payout agen |

## Struktur Folder

- `wrangler.jsonc` — konfigurasi Worker, observability, dan binding D1 (tanpa `database_id` palsu).
- `db/public/0001_init.sql` — migrasi skema awal `liga_public_db`.
- `db/private/0001_init.sql` — migrasi skema awal `liga_private_db`.
- `src/index.js` — router utama (`GET /api/health`, `/api/public/*`, `/api/admin/*`).
- `src/middleware/turnstile.js` — verifikasi server-side Cloudflare Turnstile.
- `src/middleware/auth.js` — verifikasi JWT HS256 (Web Crypto) & guard admin.
- `.dev.vars.example` — template variabel rahasia lokal.

## Setup Awal

### 1. Buat database D1 di Cloudflare

Jalankan perintah berikut lalu salin `database_id` asli ke dalam `wrangler.jsonc` sebelum melakukan deploy remote:

```bash
wrangler d1 create liga_public_db
wrangler d1 create liga_private_db
```

### 2. Siapkan secret lokal

Salin `.dev.vars.example` menjadi `.dev.vars` (file ini di-ignore Git) lalu isi nilainya untuk pengembangan lokal:

```bash
cp .dev.vars.example .dev.vars
```

Untuk production/remote (jangan pernah ditulis di `wrangler.jsonc` atau Git):

```bash
wrangler secret put TURNSTILE_SECRET_KEY
wrangler secret put JWT_SECRET
```

### 3. Jalankan migrasi SQL lokal

```bash
npm run db:migrate:public:local
npm run db:migrate:private:local
```

### 4. Jalankan server pengembangan lokal

```bash
npm run dev
```

Cek health endpoint:

```bash
curl http://127.0.0.1:8787/api/health
```
