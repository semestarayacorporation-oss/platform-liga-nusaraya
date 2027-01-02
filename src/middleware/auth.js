const encoder = new TextEncoder();

const DEFAULT_PBKDF2_ITERATIONS = 100000;
const SESSION_COOKIE_NAME = "nr_session";

const ROLE_ALIASES = Object.freeze({
  user: "user",
  agen: "agen",
  moderator: "moderator",
  moderator_lokal: "moderator",
  admin: "admin",
});

function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0) {
    return null;
  }
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Perbandingan byte array constant-time untuk mencegah timing attack.
 */
export function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function jsonAuthError(status, error, message) {
  return new Response(JSON.stringify({ ok: false, error, message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function normalizeRole(role) {
  if (typeof role !== "string") return null;
  return ROLE_ALIASES[role.trim().toLowerCase()] ?? null;
}

/**
 * Hash SHA-256 hex berbasis Web Crypto API dengan dukungan pepper opsional dari env.
 * Dipakai untuk blind index email/WA, hash session token, dan hash IP.
 */
export async function sha256Hex(value, pepper = "") {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Nilai yang di-hash wajib string non-kosong.");
  }
  const input = pepper ? `${pepper}:${value}` : value;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Normalisasi dan hash kontak (email / nomor WA) agar tidak ada PII plaintext di DB.
 */
export async function hashEmail(email, env = {}) {
  const normalized = String(email ?? "").trim().toLowerCase();
  const pepper = env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "";
  return sha256Hex(normalized, pepper);
}

export async function hashPhoneWa(phone, env = {}) {
  const digits = String(phone ?? "").replace(/\D+/g, "");
  const normalized = digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
  const pepper = env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "";
  return sha256Hex(normalized, pepper);
}

/**
 * Hash password menggunakan PBKDF2-SHA256 (Web Crypto API) dengan salt acak 16 byte
 * dan pepper opsional dari env (`AUTH_PEPPER` / `HASH_PEPPER`).
 * Format keluaran: `pbkdf2-sha256$<iterations>$<salt_hex>$<hash_hex>`
 */
export async function hashPassword(password, env = {}, iterations = DEFAULT_PBKDF2_ITERATIONS) {
  if (typeof password !== "string" || password.length < 8) {
    throw new TypeError("Password minimal 8 karakter.");
  }
  const pepper = env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "";
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper ? `${password}:${pepper}` : password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMaterial,
    256
  );
  return `pbkdf2-sha256$${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derivedBits))}`;
}

/**
 * Verifikasi password terhadap hash PBKDF2-SHA256 tersimpan (constant-time).
 */
export async function verifyPassword(password, storedHash, env = {}) {
  if (typeof password !== "string" || typeof storedHash !== "string") {
    return false;
  }
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    return false;
  }
  const iterations = Number(parts[1]);
  const salt = hexToBytes(parts[2]);
  const expectedHash = hexToBytes(parts[3]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 500000 || !salt || !expectedHash) {
    return false;
  }

  const pepper = env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "";
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper ? `${password}:${pepper}` : password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    keyMaterial,
    expectedHash.length * 8
  );
  return timingSafeEqualBytes(new Uint8Array(derivedBits), expectedHash);
}

/**
 * Generate opaque session token 32-byte acak (Web Crypto API) & hash untuk disimpan di PRIVATE_DB.
 */
export function generateSessionToken() {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashSessionToken(token, env = {}) {
  const pepper = env.AUTH_PEPPER ?? env.HASH_PEPPER ?? "";
  return sha256Hex(token, pepper);
}

function extractSessionToken(request) {
  const authHeader = request.headers.get("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (bearerMatch?.[1]) {
    return bearerMatch[1].trim();
  }

  const cookieHeader = request.headers.get("cookie") ?? "";
  if (cookieHeader) {
    const cookies = cookieHeader.split(";");
    for (const cookie of cookies) {
      const idx = cookie.indexOf("=");
      if (idx === -1) continue;
      const key = cookie.slice(0, idx).trim();
      if (key === SESSION_COOKIE_NAME) {
        const value = cookie.slice(idx + 1).trim();
        return value ? decodeURIComponent(value) : null;
      }
    }
  }
  return null;
}

/**
 * Verifikasi session token revocable ke PRIVATE_DB (tabel `sessions` + `users`).
 * Mendukung RBAC: 'user', 'agen', 'moderator' (alias 'moderator_lokal'), dan 'admin'.
 */
export async function verifySession(request, env) {
  if (!env.PRIVATE_DB) {
    return {
      ok: false,
      error: "private_db_not_bound",
      response: jsonAuthError(503, "private_db_not_bound", "PRIVATE_DB belum terhubung."),
    };
  }

  const rawToken = extractSessionToken(request);
  if (!rawToken) {
    return {
      ok: false,
      error: "unauthorized",
      response: jsonAuthError(
        401,
        "unauthorized",
        "Session token wajib disertakan melalui Authorization: Bearer atau cookie nr_session."
      ),
    };
  }

  const tokenHash = await hashSessionToken(rawToken, env);
  const row = await env.PRIVATE_DB
    .prepare(
      `SELECT
         s.id AS session_id,
         s.status AS session_status,
         s.expires_at,
         s.revoked_at,
         u.id AS user_id,
         u.nama,
         u.role_akses,
         u.level_validasi,
         u.reputasi_poin,
         u.province_code,
         u.region_id_rw,
         u.status AS user_status
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?
       LIMIT 1`
    )
    .bind(tokenHash)
    .first();

  if (!row) {
    return {
      ok: false,
      error: "invalid_session",
      response: jsonAuthError(401, "invalid_session", "Sesi tidak ditemukan atau tidak valid."),
    };
  }

  if (row.session_status !== "active" || row.revoked_at !== null) {
    return {
      ok: false,
      error: "session_revoked",
      response: jsonAuthError(401, "session_revoked", "Sesi telah dicabut."),
    };
  }

  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return {
      ok: false,
      error: "session_expired",
      response: jsonAuthError(401, "session_expired", "Sesi telah kedaluwarsa."),
    };
  }

  if (row.user_status !== "aktif") {
    return {
      ok: false,
      error: "account_inactive",
      response: jsonAuthError(403, "account_inactive", "Akun tidak aktif."),
    };
  }

  const role = normalizeRole(row.role_akses);
  if (!role) {
    return {
      ok: false,
      error: "invalid_role",
      response: jsonAuthError(403, "invalid_role", "Peran akun tidak dikenali."),
    };
  }

  return {
    ok: true,
    session: {
      id: row.session_id,
      expiresAt: row.expires_at,
    },
    user: {
      id: row.user_id,
      nama: row.nama,
      role,
      rawRole: row.role_akses,
      levelValidasi: row.level_validasi,
      reputasiPoin: row.reputasi_poin,
      provinceCode: row.province_code,
      regionIdRw: row.region_id_rw,
    },
  };
}

/**
 * Guard RBAC generik untuk endpoint Dashboard/terautentikasi.
 * Contoh: requireAuth(request, env, ['admin', 'moderator'])
 */
export async function requireAuth(request, env, allowedRoles = []) {
  const result = await verifySession(request, env);
  if (!result.ok) {
    return result;
  }

  if (allowedRoles.length > 0) {
    const normalizedAllowed = new Set(allowedRoles.map(normalizeRole).filter(Boolean));
    if (!normalizedAllowed.has(result.user.role)) {
      return {
        ok: false,
        error: "forbidden",
        response: jsonAuthError(403, "forbidden", "Akses ditolak untuk peran Anda."),
      };
    }
  }

  return result;
}

export async function requireAdminAuth(request, env) {
  return requireAuth(request, env, ["admin"]);
}
