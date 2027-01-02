import {
  generateSessionToken,
  hashEmail,
  hashPassword,
  hashPhoneWa,
  hashSessionToken,
  sha256Hex,
  verifyPassword,
  verifySession,
} from "../middleware/auth.js";
import { requireTurnstile } from "../middleware/turnstile.js";

const SESSION_COOKIE_NAME = "nr_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari
const PROVINCE_CODE_RE = /^[0-9]{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function jsonNoStore(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function buildSessionCookie(rawToken, requestUrl, maxAgeSeconds) {
  const isSecure = requestUrl.protocol === "https:";
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecure) attrs.push("Secure");
  return attrs.join("; ");
}

function clearSessionCookie(requestUrl) {
  const isSecure = requestUrl.protocol === "https:";
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) attrs.push("Secure");
  return attrs.join("; ");
}

function extractRawToken(request) {
  const authHeader = request.headers.get("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (bearerMatch?.[1]) {
    return bearerMatch[1].trim();
  }
  const cookieHeader = request.headers.get("cookie") ?? "";
  if (cookieHeader) {
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
        const val = part.slice(idx + 1).trim();
        return val ? decodeURIComponent(val) : null;
      }
    }
  }
  return null;
}

async function createSessionRecord(request, env, userId) {
  const rawToken = generateSessionToken();
  const tokenHash = await hashSessionToken(rawToken, env);
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  const ipHash = ip ? await sha256Hex(ip, env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "") : null;
  const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 240);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const sessionId = `ses-${crypto.randomUUID()}`;

  await env.PRIVATE_DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, ip_hash, user_agent, status, expires_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  )
    .bind(sessionId, userId, tokenHash, ipHash, userAgent || null, expiresAt)
    .run();

  return { rawToken, sessionId, expiresAt };
}

/**
 * POST /api/auth/register (dilindungi Cloudflare Turnstile)
 */
async function handleRegister(request, url, env) {
  if (!env.PRIVATE_DB) {
    return jsonNoStore({ ok: false, error: "private_db_not_bound" }, 503);
  }

  const turnstileRejection = await requireTurnstile(request, env);
  if (turnstileRejection) {
    return turnstileRejection;
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json", message: "Format JSON tidak valid." }, 400);
  }

  const nama = String(body?.nama ?? "").trim();
  const email = String(body?.email ?? "").trim().toLowerCase();
  const wa = body?.wa ? String(body.wa).trim() : "";
  const password = String(body?.password ?? "");
  const provinceCode = String(body?.province_code ?? "31").trim();
  const regionIdRw = body?.region_id_rw ? String(body.region_id_rw).trim() : null;
  const consent = body?.consent_uu_pdp === true || body?.consent_uu_pdp === 1;

  if (nama.length < 3 || nama.length > 80) {
    return jsonNoStore({ ok: false, error: "invalid_name", message: "Nama wajib 3–80 karakter." }, 400);
  }
  if (!EMAIL_RE.test(email)) {
    return jsonNoStore({ ok: false, error: "invalid_email", message: "Format email tidak valid." }, 400);
  }
  if (password.length < 8) {
    return jsonNoStore({ ok: false, error: "weak_password", message: "Password minimal 8 karakter." }, 400);
  }
  if (!PROVINCE_CODE_RE.test(provinceCode)) {
    return jsonNoStore({ ok: false, error: "invalid_province_code", message: "Kode provinsi harus 2 digit." }, 400);
  }
  if (!consent) {
    return jsonNoStore({ ok: false, error: "consent_required", message: "Persetujuan UU PDP wajib dicentang." }, 400);
  }

  const emailHash = await hashEmail(email, env);
  const waHash = wa ? await hashPhoneWa(wa, env) : null;
  const passwordHash = await hashPassword(password, env);
  const userId = `usr-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();

  const existing = await env.PRIVATE_DB.prepare(
    `SELECT id FROM users WHERE email_hash = ? OR (? IS NOT NULL AND wa_hash = ?) LIMIT 1`
  )
    .bind(emailHash, waHash, waHash)
    .first();

  if (existing) {
    return jsonNoStore(
      { ok: false, error: "account_exists", message: "Email atau nomor WhatsApp sudah terdaftar." },
      409
    );
  }

  await env.PRIVATE_DB.prepare(
    `INSERT INTO users
       (id, nama, email_hash, wa_hash, password_hash, role_akses, level_validasi, reputasi_poin, province_code, region_id_rw, status, consent_uu_pdp, consent_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, 'user', 1, 0, ?, ?, 'aktif', 1, ?, ?)`
  )
    .bind(userId, nama, emailHash, waHash, passwordHash, provinceCode, regionIdRw, nowIso, nowIso)
    .run();

  const session = await createSessionRecord(request, env, userId);

  return jsonNoStore(
    {
      ok: true,
      user: {
        id: userId,
        nama,
        role: "user",
        levelValidasi: 1,
        reputasiPoin: 0,
        provinceCode,
        regionIdRw,
      },
      session: { expiresAt: session.expiresAt },
    },
    201,
    {
      "set-cookie": buildSessionCookie(session.rawToken, url, Math.floor(SESSION_TTL_MS / 1000)),
    }
  );
}

/**
 * POST /api/auth/login (dilindungi Cloudflare Turnstile)
 */
async function handleLogin(request, url, env) {
  if (!env.PRIVATE_DB) {
    return jsonNoStore({ ok: false, error: "private_db_not_bound" }, 503);
  }

  const turnstileRejection = await requireTurnstile(request, env);
  if (turnstileRejection) {
    return turnstileRejection;
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ ok: false, error: "invalid_json", message: "Format JSON tidak valid." }, 400);
  }

  const email = String(body?.email ?? "").trim().toLowerCase();
  const password = String(body?.password ?? "");

  if (!EMAIL_RE.test(email) || password.length === 0) {
    return jsonNoStore(
      { ok: false, error: "invalid_credentials", message: "Email dan password wajib diisi." },
      400
    );
  }

  const emailHash = await hashEmail(email, env);
  const user = await env.PRIVATE_DB.prepare(
    `SELECT id, nama, password_hash, role_akses, level_validasi, reputasi_poin, province_code, region_id_rw, status
     FROM users
     WHERE email_hash = ?
     LIMIT 1`
  )
    .bind(emailHash)
    .first();

  if (!user) {
    return jsonNoStore(
      { ok: false, error: "invalid_credentials", message: "Email atau password tidak sesuai." },
      401
    );
  }

  const valid = await verifyPassword(password, user.password_hash, env);
  if (!valid) {
    return jsonNoStore(
      { ok: false, error: "invalid_credentials", message: "Email atau password tidak sesuai." },
      401
    );
  }

  if (user.status !== "aktif") {
    return jsonNoStore({ ok: false, error: "account_inactive", message: "Akun tidak aktif." }, 403);
  }

  const nowIso = new Date().toISOString();
  await env.PRIVATE_DB.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`)
    .bind(nowIso, nowIso, user.id)
    .run();

  const session = await createSessionRecord(request, env, user.id);
  const normalizedRole = user.role_akses === "moderator_lokal" ? "moderator" : user.role_akses;

  return jsonNoStore(
    {
      ok: true,
      user: {
        id: user.id,
        nama: user.nama,
        role: normalizedRole,
        rawRole: user.role_akses,
        levelValidasi: user.level_validasi,
        reputasiPoin: user.reputasi_poin,
        provinceCode: user.province_code,
        regionIdRw: user.region_id_rw,
      },
      session: { expiresAt: session.expiresAt },
    },
    200,
    {
      "set-cookie": buildSessionCookie(session.rawToken, url, Math.floor(SESSION_TTL_MS / 1000)),
    }
  );
}

/**
 * POST /api/auth/logout — cabut sesi aktif di PRIVATE_DB & bersihkan cookie.
 */
async function handleLogout(request, url, env) {
  const rawToken = extractRawToken(request);
  if (rawToken && env.PRIVATE_DB) {
    const tokenHash = await hashSessionToken(rawToken, env);
    await env.PRIVATE_DB.prepare(
      `UPDATE sessions SET status = 'revoked', revoked_at = ? WHERE token_hash = ?`
    )
      .bind(new Date().toISOString(), tokenHash)
      .run();
  }
  return jsonNoStore({ ok: true, message: "Sesi berhasil diakhiri." }, 200, {
    "set-cookie": clearSessionCookie(url),
  });
}

/**
 * GET /api/auth/me — cek sesi aktif saat dashboard dibuka.
 */
async function handleMe(request, env) {
  const auth = await verifySession(request, env);
  if (!auth.ok) return auth.response;
  return jsonNoStore({ ok: true, user: auth.user, session: auth.session });
}

export async function handleAuthRoutes(request, url, env) {
  if (request.method === "POST" && url.pathname === "/api/auth/register") {
    return handleRegister(request, url, env);
  }
  if (request.method === "POST" && url.pathname === "/api/auth/login") {
    return handleLogin(request, url, env);
  }
  if (request.method === "POST" && url.pathname === "/api/auth/logout") {
    return handleLogout(request, url, env);
  }
  if (request.method === "GET" && url.pathname === "/api/auth/me") {
    return handleMe(request, env);
  }
  return jsonNoStore({ ok: false, error: "not_found" }, 404);
}