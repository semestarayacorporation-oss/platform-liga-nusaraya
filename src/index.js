import { requireAdminAuth } from "./middleware/auth.js";
import { requireTurnstile } from "./middleware/turnstile.js";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Handler /api/public/* HANYA menerima binding publicDb (PUBLIC_DB).
 * PRIVATE_DB tidak pernah diteruskan ke area publik.
 */
async function handlePublicRoutes(request, url, publicDb, env) {
  if (!publicDb) {
    return jsonResponse({ ok: false, error: "public_db_not_bound" }, 503);
  }

  if (request.method === "GET" && url.pathname === "/api/public/regions") {
    const level = url.searchParams.get("level");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 100);

    const query = level
      ? publicDb
          .prepare(
            "SELECT code, name, level, parent_code, slug, is_active FROM regions WHERE is_active = 1 AND level = ? ORDER BY name ASC LIMIT ?"
          )
          .bind(level, limit)
      : publicDb
          .prepare(
            "SELECT code, name, level, parent_code, slug, is_active FROM regions WHERE is_active = 1 ORDER BY name ASC LIMIT ?"
          )
          .bind(limit);

    const { results } = await query.all();
    return jsonResponse({ ok: true, data: results });
  }

  if (request.method === "GET" && url.pathname === "/api/public/scores") {
    const period = url.searchParams.get("period");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 100);

    const query = period
      ? publicDb
          .prepare(
            "SELECT region_code, period, total_score, contribution_score, trust_score, crowdfunding_score, rank_position, computed_at FROM region_scores WHERE period = ? ORDER BY total_score DESC LIMIT ?"
          )
          .bind(period, limit)
      : publicDb
          .prepare(
            "SELECT region_code, period, total_score, contribution_score, trust_score, crowdfunding_score, rank_position, computed_at FROM region_scores ORDER BY total_score DESC LIMIT ?"
          )
          .bind(limit);

    const { results } = await query.all();
    return jsonResponse({ ok: true, data: results });
  }

  if (request.method === "POST" && url.pathname === "/api/public/contributions") {
    const turnstileRejection = await requireTurnstile(request, env);
    if (turnstileRejection) {
      return turnstileRejection;
    }

    return jsonResponse(
      {
        ok: false,
        error: "not_implemented",
        message: "Endpoint tulis kontribusi publik siap diimplementasikan di src/routes/.",
      },
      501
    );
  }

  return jsonResponse({ ok: false, error: "not_found" }, 404);
}

/**
 * Handler /api/admin/* hanya dijalankan setelah verifikasi JWT role=admin berhasil.
 * Akses PRIVATE_DB diisolasi di area ini.
 */
async function handleAdminRoutes(request, url, privateDb, admin) {
  if (!privateDb) {
    return jsonResponse({ ok: false, error: "private_db_not_bound" }, 503);
  }

  if (request.method === "GET" && url.pathname === "/api/admin/overview") {
    const [users, orders, ledger, payouts] = await privateDb.batch([
      privateDb.prepare("SELECT COUNT(*) AS count FROM users"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM verifications_orders"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM financial_ledger"),
      privateDb.prepare("SELECT COUNT(*) AS count FROM agent_wallets_payouts"),
    ]);

    return jsonResponse({
      ok: true,
      actor: admin?.sub ?? null,
      counts: {
        users: users.results?.[0]?.count ?? 0,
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
          },
        });
      }

      if (url.pathname.startsWith("/api/public/")) {
        // Isolasi ketat: hanya PUBLIC_DB yang diteruskan ke handler publik.
        return await handlePublicRoutes(request, url, env.PUBLIC_DB, {
          TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY,
        });
      }

      if (url.pathname.startsWith("/api/admin/")) {
        const auth = await requireAdminAuth(request, env);
        if (!auth.ok) {
          return auth.response;
        }
        return await handleAdminRoutes(request, url, env.PRIVATE_DB, auth.payload);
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
