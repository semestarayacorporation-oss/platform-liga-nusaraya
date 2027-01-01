const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64UrlToBytes(input) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function jsonAuthError(status, error, message) {
  return new Response(JSON.stringify({ ok: false, error, message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Verifikasi JWT HS256 menggunakan Web Crypto API (tanpa perbandingan string langsung).
 */
export async function verifyJwt(token, secret) {
  if (!secret || typeof secret !== "string") {
    return { ok: false, error: "jwt_not_configured" };
  }
  if (!token || typeof token !== "string") {
    return { ok: false, error: "missing_token" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, error: "malformed_token" };
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  let header;
  let payload;
  let signature;
  try {
    header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64)));
    payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64)));
    signature = base64UrlToBytes(signatureB64);
  } catch {
    return { ok: false, error: "malformed_token" };
  }

  if (header?.alg !== "HS256") {
    return { ok: false, error: "unsupported_algorithm" };
  }

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signingInput = encoder.encode(`${headerB64}.${payloadB64}`);
  const validSignature = await crypto.subtle.verify("HMAC", key, signature, signingInput);
  if (!validSignature) {
    return { ok: false, error: "invalid_signature" };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.nbf === "number" && payload.nbf > nowSeconds) {
    return { ok: false, error: "token_not_yet_valid" };
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
    return { ok: false, error: "token_expired" };
  }

  return { ok: true, payload };
}

/**
 * Middleware auth ketat untuk route /api/admin/*.
 * Wajib header `Authorization: Bearer <jwt>` dengan claim `role === "admin"`.
 */
export async function requireAdminAuth(request, env) {
  if (!env.JWT_SECRET) {
    return {
      ok: false,
      response: jsonAuthError(
        503,
        "jwt_not_configured",
        "JWT_SECRET belum dikonfigurasi pada runtime."
      ),
    };
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return {
      ok: false,
      response: jsonAuthError(
        401,
        "unauthorized",
        "Header Authorization: Bearer <token> wajib disertakan."
      ),
    };
  }

  const result = await verifyJwt(match[1], env.JWT_SECRET);
  if (!result.ok) {
    return {
      ok: false,
      response: jsonAuthError(401, result.error, "Token autentikasi tidak valid."),
    };
  }

  if (result.payload?.role !== "admin") {
    return {
      ok: false,
      response: jsonAuthError(403, "forbidden", "Akses khusus admin."),
    };
  }

  return { ok: true, payload: result.payload };
}
