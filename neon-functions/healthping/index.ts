import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});

pool.on("error", (err) => {
  console.error("[healthping] idle pg pool error:", err.message);
});

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/") {
      try {
        const res = await pool.query("SELECT now() AS server_time, current_database() AS db");
        return Response.json({
          status: "ok",
          service: "boi-hat-neon-function",
          branch: process.env.NEON_BRANCH || "unknown",
          db: res.rows[0]?.db,
          server_time: res.rows[0]?.server_time,
        });
      } catch (err: any) {
        return Response.json(
          { status: "error", message: err?.message || "DB query failed" },
          { status: 500 },
        );
      }
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  },
};
