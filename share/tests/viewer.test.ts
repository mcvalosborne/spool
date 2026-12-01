import { describe, expect, it, onTestFinished } from "vitest";
import { GET as detailRoute, PATCH as patchRoute } from "@/app/api/v1/videos/[id]/route";
import { GET as commentsGet, POST as commentsPost } from "@/app/api/v/[id]/comments/route";
import { POST as eventsRoute } from "@/app/api/v/[id]/events/route";
import { GET as posterRoute } from "@/app/api/v/[id]/poster/route";
import { GET as sourceRoute } from "@/app/api/v/[id]/source/route";
import { GET as streamRoute } from "@/app/api/v/[id]/stream/route";
import { POST as unlockRoute } from "@/app/api/v/[id]/unlock/route";
import { POST as loginRoute } from "@/app/api/owner/login/route";
import { DELETE as ownerDeleteVideo, PATCH as ownerPatch } from "@/app/api/owner/videos/[id]/route";
import { DELETE as ownerDeleteComment } from "@/app/api/owner/videos/[id]/comments/[commentId]/route";
import { resolveViewer } from "@/lib/access";
import { query } from "@/lib/db";
import { BASE, cookieFrom, ctx, readyVideo, req, TOKEN, type ReqOptions } from "./helpers";

const unlock = (id: string, json: unknown, o: ReqOptions = {}) =>
  unlockRoute(req("POST", `/api/v/${id}/unlock`, { json, ...o }), ctx({ id }));
const patch = (id: string, json: unknown) =>
  patchRoute(req("PATCH", `/api/v1/videos/${id}`, { bearer: TOKEN(), json }), ctx({ id }));
const detail = async (id: string) =>
  (await detailRoute(req("GET", `/api/v1/videos/${id}`, { bearer: TOKEN() }), ctx({ id }))).json();
const sid = (n: number) => `session-${String(n).padStart(12, "0")}`;
const event = (id: string, json: unknown, o: ReqOptions = {}) =>
  eventsRoute(req("POST", `/api/v/${id}/events`, { json, ...o }), ctx({ id }));

async function ownerCookie(): Promise<string> {
  const res = await loginRoute(req("POST", "/api/owner/login", { json: { password: process.env.OWNER_PASSWORD }, ip: "10.9.9.9" }), ctx({}));
  expect(res.status).toBe(200);
  return cookieFrom(res);
}

describe("password gate", () => {
  it("keeps the video locked until the right password is given", async () => {
    const v = await readyVideo({ patch: { password: "open sesame 42" } });

    const access = await resolveViewer(v.id, null);
    expect(access).toMatchObject({ state: "gated", needsPassword: true, needsEmail: false });

    // nothing playable leaks while locked
    for (const route of [sourceRoute, streamRoute, posterRoute, commentsGet]) {
      const res = await route(req("GET", `/api/v/${v.id}/x`), ctx({ id: v.id }));
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: "locked" });
    }
    expect((await event(v.id, { sessionId: sid(1), type: "start", positionSec: 0, watched: [] })).status).toBe(401);

    const wrong = await unlock(v.id, { password: "open sesame 43" }, { ip: "10.0.0.1" });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    expect((await unlock(v.id, {}, { ip: "10.0.0.1" })).status).toBe(401);

    const right = await unlock(v.id, { password: "open sesame 42" }, { ip: "10.0.0.1" });
    expect(right.status).toBe(200);
    const setCookie = right.headers.get("set-cookie")!;
    expect(setCookie).toContain(`spool_v_${v.id}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    const cookie = cookieFrom(right);

    expect((await resolveViewer(v.id, cookie)).state).toBe("ok");
    const source = await sourceRoute(req("GET", `/api/v/${v.id}/source`, { cookie }), ctx({ id: v.id }));
    expect(source.status).toBe(200);
    expect((await streamRoute(req("GET", `/api/v/${v.id}/stream`, { cookie }), ctx({ id: v.id }))).status).toBe(200);
  });

  it("does not accept another video's cookie, a tampered cookie, or one from before a password change", async () => {
    const a = await readyVideo({ patch: { password: "password-for-a" } });
    const b = await readyVideo({ patch: { password: "password-for-b" } });
    const cookieA = cookieFrom(await unlock(a.id, { password: "password-for-a" }, { ip: "10.0.0.2" }));
    const value = cookieA.split("=")[1]!;

    expect((await resolveViewer(b.id, `spool_v_${b.id}=${value}`)).state).toBe("gated");
    expect((await resolveViewer(a.id, `spool_v_${a.id}=${value.slice(0, -3)}abc`)).state).toBe("gated");
    expect((await resolveViewer(a.id, cookieA)).state).toBe("ok");

    await patch(a.id, { password: "a-new-password" });
    expect((await resolveViewer(a.id, cookieA)).state).toBe("gated");
  });

  it("rate-limits failed attempts per video and IP", async () => {
    const v = await readyVideo({ patch: { password: "the real password" } });
    for (let i = 0; i < 8; i++) {
      const res = await unlock(v.id, { password: `guess-${i}` }, { ip: "10.0.0.3" });
      expect(res.status).toBe(401);
    }
    const blocked = await unlock(v.id, { password: "guess-9" }, { ip: "10.0.0.3" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("900");
    // even the right password is refused while limited
    expect((await unlock(v.id, { password: "the real password" }, { ip: "10.0.0.3" })).status).toBe(429);
    // a different IP, and a different video from the same IP, are unaffected
    expect((await unlock(v.id, { password: "the real password" }, { ip: "10.0.0.4" })).status).toBe(200);
    const other = await readyVideo({ patch: { password: "other password" } });
    expect((await unlock(other.id, { password: "other password" }, { ip: "10.0.0.3" })).status).toBe(200);

    // only a hash of the IP is stored
    const rows = await query<{ key: string }>(`select key from rate_limit_hits where scope = 'unlock'`);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.key).not.toContain("10.0.0.");
  });

  it("refuses cross-origin unlock attempts", async () => {
    const v = await readyVideo({ patch: { password: "open sesame 42" } });
    expect((await unlock(v.id, { password: "open sesame 42" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await unlock(v.id, { password: "open sesame 42" }, { origin: false })).status).toBe(403);
    const fetchMeta = await unlock(v.id, { password: "open sesame 42" }, { origin: false, headers: { "sec-fetch-site": "same-origin" } });
    expect(fetchMeta.status).toBe(200);
  });
});

describe("email gate", () => {
  it("asks for an email and attaches it to the viewing session", async () => {
    const v = await readyVideo({ durationSec: 100, patch: { requireEmail: true } });
    expect(await resolveViewer(v.id, null)).toMatchObject({ state: "gated", needsPassword: false, needsEmail: true });
    expect((await unlock(v.id, {})).status).toBe(400);
    expect((await unlock(v.id, { email: "not-an-email" })).status).toBe(400);

    const ok = await unlock(v.id, { email: "Ada@Example.com" });
    expect(ok.status).toBe(200);
    const cookie = cookieFrom(ok);
    expect(await resolveViewer(v.id, cookie)).toMatchObject({ state: "ok", email: "ada@example.com" });

    await event(v.id, { sessionId: sid(2), type: "start", positionSec: 0, watched: [[0, 10]] }, { cookie });
    const d = await detail(v.id);
    expect(d.viewers).toHaveLength(1);
    expect(d.viewers[0]).toMatchObject({ email: "ada@example.com", percentWatched: 0.1 });
  });

  it("needs both when both are set", async () => {
    const v = await readyVideo({ patch: { requireEmail: true, password: "both-required-1" } });
    expect(await resolveViewer(v.id, null)).toMatchObject({ state: "gated", needsPassword: true, needsEmail: true });
    expect((await unlock(v.id, { password: "both-required-1" })).status).toBe(400);
    expect((await unlock(v.id, { email: "a@b.co", password: "nope" })).status).toBe(401);
    expect((await unlock(v.id, { email: "a@b.co", password: "both-required-1" })).status).toBe(200);
  });
});

describe("expired, revoked and unknown links look identical", () => {
  it("returns the same generic 404 for all of them", async () => {
    const revoked = await readyVideo({ patch: { revoked: true } });
    const expired = await readyVideo({ patch: { expiresAt: "2020-01-01T00:00:00Z" } });
    const gatedRevoked = await readyVideo({ patch: { revoked: true, password: "does not matter" } });
    const unknown = "Z".repeat(22);

    const bodies = new Set<string>();
    for (const id of [revoked.id, expired.id, gatedRevoked.id, unknown, "not-an-id"]) {
      expect((await resolveViewer(id, null)).state, id).toBe("unavailable");
      const calls = [
        sourceRoute(req("GET", `/api/v/${id}/source`), ctx({ id })),
        streamRoute(req("GET", `/api/v/${id}/stream`), ctx({ id })),
        posterRoute(req("GET", `/api/v/${id}/poster`), ctx({ id })),
        commentsGet(req("GET", `/api/v/${id}/comments`), ctx({ id })),
        commentsPost(req("POST", `/api/v/${id}/comments`, { json: { name: "A", body: "hi" } }), ctx({ id })),
        event(id, { sessionId: sid(3), type: "start", positionSec: 0, watched: [] }),
        unlock(id, { password: "does not matter" }),
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status, id).toBe(404);
        bodies.add(await res.text());
      }
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "not_available", message: "This link is not available." })]);
  });

  it("comes back when the owner restores it or the expiry moves out", async () => {
    const v = await readyVideo({ patch: { revoked: true } });
    await patch(v.id, { revoked: false, expiresAt: "2099-01-01T00:00:00Z" });
    expect((await resolveViewer(v.id, null)).state).toBe("ok");
  });

  it("an unlock cookie stops working once the link is revoked", async () => {
    const v = await readyVideo({ patch: { password: "open sesame 42" } });
    const cookie = cookieFrom(await unlock(v.id, { password: "open sesame 42" }));
    expect((await resolveViewer(v.id, cookie)).state).toBe("ok");
    await patch(v.id, { revoked: true });
    expect((await resolveViewer(v.id, cookie)).state).toBe("unavailable");
    expect((await streamRoute(req("GET", `/api/v/${v.id}/stream`, { cookie }), ctx({ id: v.id }))).status).toBe(404);
  });
});

describe("viewing analytics", () => {
  it("keeps one row per session and merges watched ranges on the server", async () => {
    const v = await readyVideo({ durationSec: 100 });
    const headers = {
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "x-vercel-ip-country": "GB",
      "x-vercel-ip-city": "St%20Albans",
    };
    const o = { ip: "203.0.113.7", headers };
    process.env.VERCEL = "1"; // location headers count only on Vercel
    onTestFinished(() => { delete process.env.VERCEL; });

    let res = await event(v.id, { sessionId: sid(10), type: "start", positionSec: 0, watched: [], referrer: "https://mail.example.com/inbox?x=1" }, o);
    expect(await res.json()).toEqual({ ok: true, counted: true });
    await event(v.id, { sessionId: sid(10), type: "progress", positionSec: 20, watched: [[0, 20]] }, o);
    await event(v.id, { sessionId: sid(10), type: "progress", positionSec: 30, watched: [[0, 20], [10, 30]] }, o); // overlap
    await event(v.id, { sessionId: sid(10), type: "progress", positionSec: 70, watched: [[60, 70]] }, o); // delta only
    res = await event(v.id, { sessionId: sid(10), type: "end", positionSec: 250, watched: [[90, 250]] }, o); // past the end
    expect(res.status).toBe(200);

    const d = await detail(v.id);
    expect(d.stats).toMatchObject({ views: 1, uniqueViewers: 1, completionRate: 0 });
    expect(d.stats.avgPercentWatched).toBeCloseTo(0.5, 6);
    expect(d.viewers).toHaveLength(1);
    expect(d.viewers[0]).toMatchObject({
      sessionId: sid(10),
      email: null,
      country: "GB",
      city: "St Albans",
      device: "Phone",
      browser: "Safari",
      os: "iOS",
      referrerHost: "mail.example.com",
      maxPositionSec: 100,
      watchedSec: 50,
      percentWatched: 0.5,
      ended: true,
    });

    const rows = await query<{ ip_hash: string; ranges: unknown }>(`select ip_hash, ranges from view_sessions where video_id = $1`, [v.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows[0])).not.toContain("203.0.113.7");
    expect(rows[0]!.ranges).toEqual([[0, 30], [60, 70], [90, 100]]);
  });

  it("builds the retention histogram and never counts a session twice in a bucket", async () => {
    const v = await readyVideo({ durationSec: 10 }); // 10 one-second buckets
    await event(v.id, { sessionId: sid(20), type: "progress", positionSec: 10, watched: [[0, 10]] }, { ip: "198.51.100.1" });
    await event(v.id, { sessionId: sid(21), type: "progress", positionSec: 5, watched: [[0, 5]] }, { ip: "198.51.100.2" });
    await event(v.id, { sessionId: sid(22), type: "progress", positionSec: 2, watched: [[0, 2]] }, { ip: "198.51.100.3" });
    // replaying and resending the same ranges changes nothing
    await event(v.id, { sessionId: sid(22), type: "progress", positionSec: 2, watched: [[0, 2], [0, 1.5]] }, { ip: "198.51.100.3" });
    await event(v.id, { sessionId: sid(21), type: "end", positionSec: 5, watched: [[0, 5]] }, { ip: "198.51.100.2" });
    // a later jump adds only the new bucket
    await event(v.id, { sessionId: sid(22), type: "progress", positionSec: 9, watched: [[8, 9]] }, { ip: "198.51.100.3" });

    const d = await detail(v.id);
    expect(d.retention).toEqual({ bucketSec: 1, buckets: [3, 3, 2, 2, 2, 1, 1, 1, 2, 1], sessions: 3 });
    expect(d.stats.views).toBe(3);
    expect(d.stats.uniqueViewers).toBe(3);
    expect(d.stats.avgPercentWatched).toBeCloseTo((1 + 0.5 + 0.3) / 3, 6);
    expect(d.stats.completionRate).toBeCloseTo(1 / 3, 6);
  });

  it("counts the same IP once as a unique viewer across sessions", async () => {
    const v = await readyVideo({ durationSec: 10 });
    await event(v.id, { sessionId: sid(30), type: "start", positionSec: 0, watched: [] }, { ip: "198.51.100.9" });
    await event(v.id, { sessionId: sid(31), type: "start", positionSec: 0, watched: [] }, { ip: "198.51.100.9" });
    const d = await detail(v.id);
    expect(d.stats).toMatchObject({ views: 2, uniqueViewers: 1 });
  });

  it("does not count the owner's own views", async () => {
    const v = await readyVideo({ durationSec: 10 });
    const cookie = await ownerCookie();
    const res = await event(v.id, { sessionId: sid(40), type: "progress", positionSec: 10, watched: [[0, 10]] }, { cookie });
    expect(await res.json()).toEqual({ ok: true, counted: false });
    const d = await detail(v.id);
    expect(d.stats.views).toBe(0);
    expect(d.retention.buckets.every((n: number) => n === 0)).toBe(true);
  });

  it("validates events and refuses other origins", async () => {
    const v = await readyVideo();
    const good = { sessionId: sid(50), type: "progress", positionSec: 1, watched: [[0, 1]] };
    for (const json of [
      { ...good, sessionId: "short" },
      { ...good, sessionId: "has spaces in it!!!!!" },
      { ...good, type: "seek" },
      { ...good, positionSec: -1 },
      { ...good, watched: [[0]] },
      { ...good, watched: "all of it" },
      { ...good, watched: Array.from({ length: 501 }, () => [0, 1]) },
    ]) {
      expect((await event(v.id, json)).status, JSON.stringify(json).slice(0, 80)).toBe(400);
    }
    expect((await event(v.id, good, { origin: "https://evil.example" })).status).toBe(403);
    // sendBeacon posts text/plain: still parsed
    const beacon = await eventsRoute(
      req("POST", `/api/v/${v.id}/events`, { body: JSON.stringify(good), headers: { "content-type": "text/plain;charset=UTF-8" } }),
      ctx({ id: v.id }),
    );
    expect(beacon.status).toBe(200);
  });
});

describe("comments", () => {
  const post = (id: string, json: unknown, o: ReqOptions = {}) =>
    commentsPost(req("POST", `/api/v/${id}/comments`, { json, ...o }), ctx({ id }));
  const list = async (id: string, o: ReqOptions = {}) =>
    (await commentsGet(req("GET", `/api/v/${id}/comments`, o), ctx({ id }))).json();

  it("stores comments with an optional timestamp and returns them as plain data", async () => {
    const v = await readyVideo({ durationSec: 60 });
    const nasty = `<script>alert(1)</script> & "quotes"`;
    const res = await post(v.id, { name: "  Ada  ", body: nasty, atSec: 42.4 }, { ip: "10.1.0.1" });
    expect(res.status).toBe(201);
    const { comment } = await res.json();
    expect(comment).toEqual({ id: expect.stringMatching(/^[0-9A-Za-z]{16}$/), kind: "comment", name: "Ada", body: nasty, atSec: 42.4, createdAt: expect.any(String) });
    expect(comment).not.toHaveProperty("ipHash");

    expect((await post(v.id, { name: "Bo", body: "no timestamp" }, { ip: "10.1.0.1" })).status).toBe(201);
    expect((await post(v.id, { name: "Cy", body: "past the end", atSec: 999 }, { ip: "10.1.0.1" })).status).toBe(201);
    expect((await post(v.id, { name: "Di", body: "👍", kind: "reaction", atSec: 3 }, { ip: "10.1.0.1" })).status).toBe(201);

    const got = await list(v.id);
    expect(got.allowComments).toBe(true);
    expect(got.comments.map((c: { name: string; atSec: number | null; kind: string }) => [c.name, c.atSec, c.kind])).toEqual([
      ["Ada", 42.4, "comment"],
      ["Bo", null, "comment"],
      ["Cy", 60, "comment"],
      ["Di", 3, "reaction"],
    ]);
    // reactions do not count as comments in the stats
    expect((await detail(v.id)).stats.comments).toBe(3);
  });

  it("validates length, shape and reactions", async () => {
    const v = await readyVideo();
    const bad: unknown[] = [
      { name: "", body: "hi" },
      { name: "   ", body: "hi" },
      { name: "x".repeat(61), body: "hi" },
      { name: "A", body: "" },
      { name: "A", body: "x".repeat(2001) },
      { name: "A", body: "hi", atSec: -1 },
      { name: "A", body: "hi", atSec: "0:42" },
      { name: "A", body: "hi", kind: "announcement" },
      { name: "A", body: "not an emoji", kind: "reaction" },
      { body: "no name" },
    ];
    for (const json of bad) {
      expect((await post(v.id, json, { ip: "10.1.0.2" })).status, JSON.stringify(json).slice(0, 60)).toBe(400);
    }
    expect((await post(v.id, { name: "x".repeat(60), body: "y".repeat(2000) }, { ip: "10.1.0.2" })).status).toBe(201);
    expect((await post(v.id, { name: "A", body: "hi" }, { ip: "10.1.0.2", origin: "https://evil.example" })).status).toBe(403);
  });

  it("enforces the gate and the allowComments switch", async () => {
    const v = await readyVideo({ patch: { password: "open sesame 42" } });
    expect((await post(v.id, { name: "A", body: "hi" })).status).toBe(401);
    const cookie = cookieFrom(await unlock(v.id, { password: "open sesame 42" }));
    expect((await post(v.id, { name: "A", body: "hi" }, { cookie, ip: "10.1.0.3" })).status).toBe(201);

    await patch(v.id, { allowComments: false });
    const off = await post(v.id, { name: "A", body: "hi again" }, { cookie, ip: "10.1.0.3" });
    expect(off.status).toBe(403);
    expect(await off.json()).toMatchObject({ error: "comments_disabled" });
    expect(await list(v.id, { cookie })).toEqual({ allowComments: false, comments: [] });
  });

  it("rate-limits per IP", async () => {
    const v = await readyVideo();
    for (let i = 0; i < 12; i++) {
      expect((await post(v.id, { name: "A", body: `c${i}` }, { ip: "10.1.0.4" })).status).toBe(201);
    }
    expect((await post(v.id, { name: "A", body: "one too many" }, { ip: "10.1.0.4" })).status).toBe(429);
    expect((await post(v.id, { name: "B", body: "someone else" }, { ip: "10.1.0.5" })).status).toBe(201);
  });
});

describe("owner dashboard API", () => {
  it("rejects bad passwords, then signs in with a signed httpOnly cookie", async () => {
    const bad = await loginRoute(req("POST", "/api/owner/login", { json: { password: "wrong" }, ip: "10.2.0.1" }), ctx({}));
    expect(bad.status).toBe(401);
    expect(bad.headers.get("set-cookie")).toBeNull();

    const ok = await loginRoute(req("POST", "/api/owner/login", { json: { password: process.env.OWNER_PASSWORD }, ip: "10.2.0.1" }), ctx({}));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/^spool_owner=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    expect(ok.headers.get("set-cookie")).not.toContain(process.env.OWNER_PASSWORD);
  });

  it("rate-limits sign-in attempts", async () => {
    for (let i = 0; i < 8; i++) {
      expect((await loginRoute(req("POST", "/api/owner/login", { json: { password: `nope-${i}` }, ip: "10.2.0.2" }), ctx({}))).status).toBe(401);
    }
    const res = await loginRoute(req("POST", "/api/owner/login", { json: { password: process.env.OWNER_PASSWORD }, ip: "10.2.0.2" }), ctx({}));
    expect(res.status).toBe(429);
  });

  it("needs the cookie and the same origin for changes", async () => {
    const v = await readyVideo();
    const cookie = await ownerCookie();
    const call = (o: ReqOptions) => ownerPatch(req("PATCH", `/api/owner/videos/${v.id}`, { json: { title: "Edited" }, ...o }), ctx({ id: v.id }));

    expect((await call({})).status).toBe(401);
    expect((await call({ cookie: "spool_owner=forged.value" })).status).toBe(401);
    expect((await call({ cookie, origin: "https://evil.example" })).status).toBe(403);
    // the API bearer token is not a dashboard session
    expect((await call({ bearer: TOKEN() })).status).toBe(401);

    const ok = await call({ cookie });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ title: "Edited", shareUrl: `${BASE}/v/${v.id}` });
  });

  it("lets the owner preview locked and closed links, delete comments and delete the video", async () => {
    const v = await readyVideo({ patch: { password: "open sesame 42", revoked: true } });
    const cookie = await ownerCookie();
    expect(await resolveViewer(v.id, cookie)).toMatchObject({ state: "ok", isOwner: true, linkClosed: true });
    expect((await sourceRoute(req("GET", `/api/v/${v.id}/source`, { cookie }), ctx({ id: v.id }))).status).toBe(200);

    await patch(v.id, { revoked: false, password: null });
    const posted = await commentsPost(req("POST", `/api/v/${v.id}/comments`, { json: { name: "A", body: "delete me" }, ip: "10.2.0.3" }), ctx({ id: v.id }));
    const { comment } = await posted.json();

    const noAuth = await ownerDeleteComment(req("DELETE", "/x"), ctx({ id: v.id, commentId: comment.id }));
    expect(noAuth.status).toBe(401);
    const del = await ownerDeleteComment(req("DELETE", "/x", { cookie }), ctx({ id: v.id, commentId: comment.id }));
    expect(del.status).toBe(200);
    expect((await detail(v.id)).comments).toEqual([]);
    expect((await ownerDeleteComment(req("DELETE", "/x", { cookie }), ctx({ id: v.id, commentId: comment.id }))).status).toBe(404);

    expect((await ownerDeleteVideo(req("DELETE", "/x", { cookie }), ctx({ id: v.id }))).status).toBe(200);
    expect((await resolveViewer(v.id, cookie)).state).toBe("unavailable");
  });
});
