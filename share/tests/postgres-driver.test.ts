import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { GET as detailRoute } from "@/app/api/v1/videos/[id]/route";
import { POST as commentsPost } from "@/app/api/v/[id]/comments/route";
import { POST as eventsRoute } from "@/app/api/v/[id]/events/route";
import { POST as unlockRoute } from "@/app/api/v/[id]/unlock/route";
import { resolveViewer } from "@/lib/access";
import { closeDb, createPostgresDriver, query, schemaSql, useDriver } from "@/lib/db";
import { cookieFrom, ctx, readyVideo, req, TOKEN } from "./helpers";

/**
 * Production talks to Postgres through the `postgres` package (prepare:false).
 * No real server is available here, so this runs that exact driver over the wire
 * protocol against an in-memory PGlite. It proves the SQL, parameter passing and
 * type handling work through postgres.js, not just through PGlite's own API.
 */
const PORT = 54_329;
let db: PGlite;
let server: PGLiteSocketServer;

beforeAll(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, port: PORT, host: "127.0.0.1" });
  await server.start();
  const driver = createPostgresDriver(`postgres://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`, 1);
  useDriver(driver);
  await (await driver).query(schemaSql());
});

afterAll(async () => {
  await closeDb();
  await server.stop();
  await db.close();
});

describe("postgres.js driver", () => {
  it("applies the schema twice without error and turns RLS on with no policies", async () => {
    await query(schemaSql());
    const tables = await query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' order by c.relname`,
    );
    expect(tables.map((t) => t.relname)).toEqual(["ai_runs", "comments", "connect_codes", "devices", "email_codes", "notices", "rate_limit_hits", "retention_buckets", "settings", "tag_proposals", "tag_snippets", "tags", "videos", "view_sessions"]);
    expect(tables.every((t) => t.relrowsecurity === true)).toBe(true);
    const policies = await query(`select 1 from pg_policies where schemaname = 'public'`);
    expect(policies).toHaveLength(0);
  });

  it("runs the full flow: create, gate, events in a transaction, comments, stats", async () => {
    const v = await readyVideo({ durationSec: 10, patch: { password: "open sesame 42", expiresAt: "2099-01-01T00:00:00Z" } });
    expect((await resolveViewer(v.id, null)).state).toBe("gated");

    const wrong = await unlockRoute(req("POST", "/x", { json: { password: "nope" }, ip: "10.3.0.1" }), ctx({ id: v.id }));
    expect(wrong.status).toBe(401);
    const right = await unlockRoute(req("POST", "/x", { json: { password: "open sesame 42" }, ip: "10.3.0.1" }), ctx({ id: v.id }));
    expect(right.status).toBe(200);
    const cookie = cookieFrom(right);

    const send = (sessionId: string, watched: number[][], ip: string) =>
      eventsRoute(req("POST", "/x", { json: { sessionId, type: "progress", positionSec: 5, watched }, cookie, ip }), ctx({ id: v.id }));
    expect((await send("pg-session-00000001", [[0, 10]], "10.3.0.1")).status).toBe(200);
    expect((await send("pg-session-00000002", [[0, 5]], "10.3.0.2")).status).toBe(200);
    expect((await send("pg-session-00000002", [[0, 5], [4, 6]], "10.3.0.2")).status).toBe(200);

    const comment = await commentsPost(req("POST", "/x", { json: { name: "Ada", body: "hello", atSec: 2.5 }, cookie, ip: "10.3.0.1" }), ctx({ id: v.id }));
    expect(comment.status).toBe(201);

    const d = await (await detailRoute(req("GET", "/x", { bearer: TOKEN() }), ctx({ id: v.id }))).json();
    expect(d).toMatchObject({
      status: "ready",
      linkStatus: "active",
      hasPassword: true,
      sizeBytes: 1000,
      expiresAt: "2099-01-01T00:00:00.000Z",
      stats: { views: 2, uniqueViewers: 2, comments: 1, completionRate: 0.5 },
      retention: { bucketSec: 1, buckets: [2, 2, 2, 2, 2, 2, 1, 1, 1, 1], sessions: 2 },
    });
    expect(d.stats.avgPercentWatched).toBeCloseTo(0.8, 6);
    expect(d.comments[0]).toMatchObject({ name: "Ada", body: "hello", atSec: 2.5 });
    expect(typeof d.createdAt).toBe("string");
    expect(d.viewers.map((x: { percentWatched: number }) => x.percentWatched).sort()).toEqual([0.6, 1]);
  });

  it("rolls a transaction back on error", async () => {
    const { transaction } = await import("@/lib/db");
    await expect(
      transaction(async (q) => {
        await q(`insert into rate_limit_hits (scope, key) values ($1, $2)`, ["rollback-test", "k"]);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await query(`select 1 from rate_limit_hits where scope = $1`, ["rollback-test"])).toHaveLength(0);
  });
});
