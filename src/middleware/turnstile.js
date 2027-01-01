const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function jsonError(status, error, message) {
  return new Response(JSON.stringify({ ok: false, error, message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Verifikasi token Cloudflare Turnstile di sisi server.
 * Secret hanya dibaca dari env.TURNSTILE_SECRET_KEY (tidak pernah di-hardcode).
 */
export async function verifyTurnstileToken(token, secretKey, remoteIp = null) {
  if (!secretKey) {
    return { ok: false, error: "turnstile_not_configured" };
  }
  if (!token || typeof token !== "string") {
    return { ok: false, error: "missing_turnstile_token" };
  }

  const formData = new FormData();
  formData.append("secret", secretKey);
  formData.append("response", token.trim());
  if (remoteIp) {
    formData.append("remoteip", remoteIp);
  }

  const response = await fetch(SITEVERIFY_URL, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    return { ok: false, error: "turnstile_siteverify_failed", status: response.status };
  }

  const outcome = await response.json();
  return {
    ok: outcome.success === true,
    error: outcome.success === true ? null : "turnstile_verification_failed",
    errorCodes: outcome["error-codes"] ?? [],
  };
}

/**
 * Middleware untuk melindungi endpoint tulis publik dari bot.
 * Token dibaca dari header `cf-turnstile-response` atau field body `turnstileToken`.
 * Mengembalikan `Response` error jika gagal, atau `null` jika valid.
 */
export async function requireTurnstile(request, env) {
  if (!env.TURNSTILE_SECRET_KEY) {
    return jsonError(
      503,
      "turnstile_not_configured",
      "TURNSTILE_SECRET_KEY belum dikonfigurasi pada runtime."
    );
  }

  let token = request.headers.get("cf-turnstile-response");
  if (!token && ["POST", "PUT", "PATCH"].includes(request.method)) {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        const body = await request.clone().json();
        token = body?.turnstileToken ?? body?.["cf-turnstile-response"] ?? null;
      } catch {
        return jsonError(400, "invalid_json", "Body JSON tidak valid.");
      }
    }
  }

  if (!token) {
    return jsonError(
      403,
      "missing_turnstile_token",
      "Token Turnstile wajib disertakan."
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
    return jsonError(
      403,
      result.error ?? "turnstile_verification_failed",
      "Verifikasi Turnstile gagal."
    );
  }

  return null;
}
