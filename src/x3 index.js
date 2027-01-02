import { requireAdminAuth } from "./middleware/auth.js";
import { handleAuthRoutes } from "./routes/auth.js";
import { handleDashboardRoutes } from "./routes/dashboard.js";
import { handlePublicRoutes } from "./routes/public.js";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Handler /api/admin/* hanya dijalankan setelah verifikasi session RBAC (role admin)
 * ke PRIVATE_DB berhasil.
 */
async function handleAdminRoutes(request, url, privateDb, user) {
  if (!privateDb) {
    return jsonResponse({ ok: false, error: "private_db_not_bound" }, 503);
  }

  if (request.method === "GET" && url.pathname === "/api/admin/overview") {
    const [users, sessions, orders, ledger, payouts] = await privateDb.batch([
      privateDb.prepare("SELECT COUNT(*) AS count FROM users"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM sessions WHERE status = 'active'"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM verifications_orders"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM financial_ledger"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM agent_wallets_payouts"),
    ]);

    return jsonResponse({
      ok: true,
      actor: user?.id ?? null,
      role: user?.role ?? null,
      counts: {
        users: users.results?.[0]?.count ?? 0,
        active_sessions: sessions.results?.[0]?.count ?? 0,
        verifications_orders: orders.results?.[0]?.count ?? 0,
        financial_ledger: ledger.results?.[0]?.count ?? 0,
        agent_wallets_payouts: payouts.results?.[0]?.count ?? 0,
      },
    });
  }

  return jsonResponse({ ok: false, error: "not_found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const requestId = crypto.randomUUID();

    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        return jsonResponse({
          ok: true,
          service: "platform-liga-nusaraya",
          timestamp: new Date().toISOString(),
          bindings: {
            publicDb: Boolean(env.PUBLIC_DB),
            privateDb: Boolean(env.PRIVATE_DB),
            assets: Boolean(env.ASSETS),
          },
        });
      }

      if (url.pathname.startsWith("/api/public/")) {
        // Isolasi ketat: hanya PUBLIC_DB dan TURNSTILE_SECRET_KEY yang diteruskan.
        return await handlePublicRoutes(request, url, env.PUBLIC_DB, {
          TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY,
        });
      }

      if (url.pathname.startsWith("/api/auth/")) {
        return await handleAuthRoutes(request, url, env);
      }

      if (url.pathname.startsWith("/api/dashboard/")) {
        return await handleDashboardRoutes(request, url, env);
      }

      if (url.pathname.startsWith("/api/admin/")) {
        const auth = await requireAdminAuth(request, env);
        if (!auth.ok) {
          return auth.response;
        }
        return await handleAdminRoutes(request, url, env.PRIVATE_DB, auth.user);
      }

      if (url.pathname.startsWith("/api/")) {
        return jsonResponse({ ok: false, error: "not_found" }, 404);
      }

      // Fallback asset serving untuk route non-/api/* (Landing Page, Dashboard & JSON statis wilayah).
      if (env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        if (assetResponse.status !== 404) {
          return assetResponse;
        }
        const accept = request.headers.get("accept") ?? "";
        const hasExtension = /\.[a-z0-9]+$/i.test(url.pathname);
        if (request.method === "GET" && !hasExtension && accept.includes("text/html")) {
          const indexUrl = new URL("/index.html", url.origin);
          return env.ASSETS.fetch(new Request(indexUrl, request));
        }
        return assetResponse;
      }

      return jsonResponse({ ok: false, error: "not_found" }, 404);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "unhandled_error",
          requestId,
          method: request.method,
          path: url.pathname,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return jsonResponse(
        { ok: false, error: "internal_error", requestId },
        500
      );
    }
  },
};