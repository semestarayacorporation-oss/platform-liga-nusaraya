const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function jsonError(status, error, message) {
  return new Response(JSON.stringify({ ok: false, error, message }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Verifikasi server-side token Cloudflare Turnstile menggunakan TURNSTILE_SECRET_KEY.
 * Tidak pernah me-log secret ataupun token mentah.
 */
export async function verifyTurnstileToken(token, secretKey, remoteIp = null) {
  if (!secretKey || typeof secretKey !== "string") {
    return { ok: false, error: "turnstile_not_configured" };
  }
  if (!token || typeof token !== "string" || token.trim().length === 0) {
    return { ok: false, error: "missing_turnstile_token" };
  }

  const formData = new FormData();
  formData.append("secret", secretKey);
  formData.append("response", token.trim());
  formData.append("idempotency_key", crypto.randomUUID());
  if (remoteIp) {
    formData.append("remoteip", remoteIp);
  }

  let response;
  try {
    response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      body: formData,
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "turnstile_network_error",
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return { ok: false, error: "turnstile_siteverify_unreachable" };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: "turnstile_siteverify_failed",
      status: response.status,
    };
  }

  const outcome = await response.json();
  return {
    ok: outcome.success === true,
    error: outcome.success === true ? null : "turnstile_verification_failed",
    errorCodes: outcome["error-codes"] ?? [],
    hostname: outcome.hostname ?? null,
    action: outcome.action ?? null,
  };
}

async function extractTurnstileToken(request) {
  const headerToken = request.headers.get("cf-turnstile-response");
  if (headerToken && headerToken.trim().length > 0) {
    return { token: headerToken.trim(), parseError: null };
  }

  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
    return { token: null, parseError: null };
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    try {
      const body = await request.clone().json();
      const token = body?.turnstileToken ?? body?.["cf-turnstile-response"] ?? null;
      return { token: typeof token === "string" ? token.trim() : null, parseError: null };
    } catch {
      return { token: null, parseError: "invalid_json" };
    }
  }

  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    try {
      const form = await request.clone().formData();
      const token = form.get("cf-turnstile-response") ?? form.get("turnstileToken");
      return { token: typeof token === "string" ? token.trim() : null, parseError: null };
    } catch {
      return { token: null, parseError: "invalid_form_data" };
    }
  }

  return { token: null, parseError: null };
}

/**
 * Middleware Turnstile untuk melindungi seluruh aksi tulis publik dari bot/sybil.
 * Mengembalikan `Response` error jika gagal/ditolak, atau `null` jika valid.
 */
export async function requireTurnstile(request, env) {
  if (!env?.TURNSTILE_SECRET_KEY) {
    return jsonError(
      503,
      "turnstile_not_configured",
      "TURNSTILE_SECRET_KEY belum dikonfigurasi pada runtime."
    );
  }

  const { token, parseError } = await extractTurnstileToken(request);
  if (parseError) {
    return jsonError(400, parseError, "Format payload request tidak valid.");
  }

  if (!token) {
    return jsonError(
      403,
      "missing_turnstile_token",
      "Token verifikasi Turnstile wajib disertakan."
    );
  }

  const remoteIp = request.headers.get("cf-connecting-ip");
  const result = await verifyTurnstileToken(token, env.TURNSTILE_SECRET_KEY, remoteIp);

  if (!result.ok) {
    console.warn(
      JSON.stringify({
        event: "turnstile_rejected",
        error: result.error,
        errorCodes: result.errorCodes ?? [],
      })
    );
    const status =
      result.error === "turnstile_siteverify_unreachable" ||
      result.error === "turnstile_siteverify_failed"
        ? 502
        : 403;
    return jsonError(status, result.error, "Verifikasi Turnstile gagal.");
  }

  return null;
}
