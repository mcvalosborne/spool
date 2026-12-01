import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as detailRoute } from "@/app/api/v1/videos/[id]/route";
import { POST as eventsRoute } from "@/app/api/v/[id]/events/route";
import { GET as sourceRoute } from "@/app/api/v/[id]/source/route";
import { POST as unlockRoute } from "@/app/api/v/[id]/unlock/route";
import { resolveViewer } from "@/lib/access";
import { query } from "@/lib/db";
import {
  captureCodes,
  composeCodeEmail,
  emailMode,
  type SentCode,
} from "@/lib/email";
import { assertStartupEnv } from "@/lib/env";
import { readViewerToken, viewerCookieName } from "@/lib/session";
import {
  cookieFrom,
  ctx,
  readyVideo,
  req,
  TOKEN,
  type ReqOptions,
} from "./helpers";

const unlock = (id: string, json: unknown, o: ReqOptions = {}) =>
  unlockRoute(req("POST", `/api/v/${id}/unlock`, { json, ...o }), ctx({ id }));
const codeRows = (id: string) =>
  query<{ email: string; attempts: number; code_hash: string }>(
    `select email, attempts, code_hash from email_codes where video_id = $1`,
    [id],
  );

const sent: SentCode[] = [];
const lastCode = () => sent[sent.length - 1]!.code;
/** a 6-digit code that is certainly not the right one */
const wrongCode = (right: string) =>
  String((Number(right) + 1) % 1_000_000).padStart(6, "0");

beforeAll(() => {
  process.env.EMAIL_VERIFY = "console";
  captureCodes((mail) => sent.push(mail));
});
afterAll(() => {
  delete process.env.EMAIL_VERIFY;
  captureCodes(null);
});
beforeEach(() => {
  sent.length = 0;
});

describe("email mode", () => {
  it("picks the sender from the environment", () => {
    const env = (e: Record<string, string>) =>
      e as unknown as NodeJS.ProcessEnv;
    expect(emailMode(env({ NODE_ENV: "production" }))).toBe("off");
    expect(emailMode(env({ NODE_ENV: "test" }))).toBe("off");
    expect(emailMode(env({ NODE_ENV: "development" }))).toBe("console");
    expect(
      emailMode(env({ NODE_ENV: "production", RESEND_API_KEY: "re_x" })),
    ).toBe("resend");
    expect(
      emailMode(
        env({
          NODE_ENV: "production",
          RESEND_API_KEY: "re_x",
          EMAIL_VERIFY: "off",
        }),
      ),
    ).toBe("off");
    expect(
      emailMode(env({ NODE_ENV: "production", EMAIL_VERIFY: "console" })),
    ).toBe("console");
  });

  it("refuses to start in production with a Resend key but no sender address", () => {
    const base = {
      NODE_ENV: "production",
      SPOOL_API_TOKEN: "x".repeat(20),
      OWNER_PASSWORD: "x".repeat(20),
      SESSION_SECRET: "x".repeat(20),
    };
    expect(() =>
      assertStartupEnv({
        ...base,
        RESEND_API_KEY: "re_x",
      } as unknown as NodeJS.ProcessEnv),
    ).toThrow(/EMAIL_FROM/);
    expect(() =>
      assertStartupEnv({
        ...base,
        RESEND_API_KEY: "re_x",
        EMAIL_FROM: "Spool <a@b.co>",
      } as unknown as NodeJS.ProcessEnv),
    ).not.toThrow();
    expect(() =>
      assertStartupEnv(base as unknown as NodeJS.ProcessEnv),
    ).not.toThrow();
  });

  it("writes a short plain-text mail and can leave the title out", () => {
    const withTitle = composeCodeEmail("a@b.co", "123456", "Quarterly\nplan");
    expect(withTitle.subject).toBe("Your code to watch Test Owner's video");
    expect(withTitle.text).toContain("123456");
    expect(withTitle.text).toContain("valid for 10 minutes");
    expect(withTitle.text).toContain('"Quarterly plan"');
    expect(composeCodeEmail("a@b.co", "123456", null).text).not.toContain(
      "opens",
    );
  });
});

describe("email one-time code", () => {
  it("sends a code, then unlocks with a verified cookie and marks the session", async () => {
    const v = await readyVideo({
      title: "Roadmap",
      patch: { requireEmail: true },
    });

    const step1 = await unlock(v.id, { email: "Ada@Example.com" });
    expect(step1.status).toBe(200);
    expect(await step1.json()).toEqual({ ok: false, needsCode: true });
    expect(step1.headers.get("set-cookie")).toBeNull();

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("ada@example.com");
    expect(sent[0]!.code).toMatch(/^\d{6}$/);
    expect(sent[0]!.text).toContain("Roadmap");

    // the code is stored hashed, never in the clear
    const rows = await codeRows(v.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.email).toBe("ada@example.com");
    expect(rows[0]!.code_hash).not.toContain(sent[0]!.code);

    const step2 = await unlock(v.id, {
      email: "ada@example.com",
      code: lastCode(),
    });
    expect(step2.status).toBe(200);
    expect(await step2.json()).toEqual({ ok: true });
    const cookie = cookieFrom(step2);
    const token = decodeURIComponent(cookie.split("=")[1]!);
    expect(cookie.startsWith(viewerCookieName(v.id))).toBe(true);
    expect(readViewerToken(token, v.id, null)).toEqual({
      email: "ada@example.com",
      emailVerified: true,
    });
    expect(await resolveViewer(v.id, cookie)).toMatchObject({
      state: "ok",
      email: "ada@example.com",
      emailVerified: true,
    });
    expect(
      (
        await sourceRoute(
          req("GET", `/api/v/${v.id}/source`, { cookie }),
          ctx({ id: v.id }),
        )
      ).status,
    ).toBe(200);

    await eventsRoute(
      req("POST", `/api/v/${v.id}/events`, {
        cookie,
        json: {
          sessionId: "session-verified-0001",
          type: "start",
          positionSec: 0,
          watched: [[0, 10]],
        },
      }),
      ctx({ id: v.id }),
    );
    const row = await query<{ viewer_email: string; email_verified: boolean }>(
      `select viewer_email, email_verified from view_sessions where video_id = $1`,
      [v.id],
    );
    expect(row).toEqual([
      { viewer_email: "ada@example.com", email_verified: true },
    ]);
    const detail = await (
      await detailRoute(
        req("GET", `/api/v1/videos/${v.id}`, { bearer: TOKEN() }),
        ctx({ id: v.id }),
      )
    ).json();
    expect(detail.viewers[0]).toMatchObject({
      email: "ada@example.com",
      emailVerified: true,
    });
  });

  it("gives the same answer for every address", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    const a = await unlock(
      v.id,
      { email: "first@example.com" },
      { ip: "10.2.0.1" },
    );
    const b = await unlock(
      v.id,
      { email: "second@example.org" },
      { ip: "10.2.0.2" },
    );
    expect(a.status).toBe(b.status);
    expect(await a.text()).toBe(await b.text());
  });

  it("rejects a wrong code and still accepts the right one after", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    await unlock(v.id, { email: "a@b.co" });
    const bad = await unlock(v.id, {
      email: "a@b.co",
      code: wrongCode(lastCode()),
    });
    expect(bad.status).toBe(401);
    expect((await bad.json()).error).toBe("invalid_code");
    expect(bad.headers.get("set-cookie")).toBeNull();
    // malformed codes never reach the check
    expect(
      (await unlock(v.id, { email: "a@b.co", code: "12345" })).status,
    ).toBe(400);
    expect(
      (await unlock(v.id, { email: "a@b.co", code: "abcdef" })).status,
    ).toBe(400);
    // the code belongs to one address
    expect(
      (await unlock(v.id, { email: "other@b.co", code: lastCode() })).status,
    ).toBe(410);
    expect(
      (await unlock(v.id, { email: "a@b.co", code: lastCode() })).status,
    ).toBe(200);
  });

  it("kills the code after 5 wrong tries", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    await unlock(v.id, { email: "a@b.co" });
    const right = lastCode();
    const wrong = wrongCode(right);
    for (let i = 0; i < 4; i++)
      expect(
        (await unlock(v.id, { email: "a@b.co", code: wrong })).status,
      ).toBe(401);
    const fifth = await unlock(v.id, { email: "a@b.co", code: wrong });
    expect(fifth.status).toBe(429);
    expect((await fifth.json()).error).toBe("code_locked");
    // even the right code is dead now
    const after = await unlock(v.id, { email: "a@b.co", code: right });
    expect(after.status).toBe(429);
    expect(after.headers.get("set-cookie")).toBeNull();
    // a new code starts clean
    await unlock(v.id, { email: "a@b.co" });
    expect(
      (await unlock(v.id, { email: "a@b.co", code: lastCode() })).status,
    ).toBe(200);
  });

  it("refuses an expired code", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    await unlock(v.id, { email: "a@b.co" });
    await query(
      `update email_codes set expires_at = now() - interval '1 second' where video_id = $1`,
      [v.id],
    );
    const res = await unlock(v.id, { email: "a@b.co", code: lastCode() });
    expect(res.status).toBe(410);
    expect((await res.json()).error).toBe("code_expired");
  });

  it("lets a code work only once", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    await unlock(v.id, { email: "a@b.co" });
    const code = lastCode();
    expect((await unlock(v.id, { email: "a@b.co", code })).status).toBe(200);
    expect((await unlock(v.id, { email: "a@b.co", code })).status).toBe(410);
    expect(await codeRows(v.id)).toHaveLength(0);
  });

  it("replaces the old code when a new one is requested", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    await unlock(v.id, { email: "a@b.co" });
    const first = lastCode();
    let second = first;
    // 1 in a million: the new code equals the old one. Ask again if so.
    for (let i = 0; i < 2 && second === first; i++) {
      await unlock(v.id, { email: "a@b.co" }, { ip: `10.3.0.${i}` });
      second = lastCode();
    }
    expect(second).not.toBe(first);
    expect(await codeRows(v.id)).toHaveLength(1);
    expect((await unlock(v.id, { email: "a@b.co", code: first })).status).toBe(
      401,
    );
    expect((await unlock(v.id, { email: "a@b.co", code: second })).status).toBe(
      200,
    );
  });

  it("limits sends per IP and per address", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    // per address: 3 in 15 minutes, whatever the IP
    for (let i = 0; i < 3; i++) {
      expect(
        (await unlock(v.id, { email: "busy@b.co" }, { ip: `10.4.0.${i}` }))
          .status,
      ).toBe(200);
    }
    const perEmail = await unlock(
      v.id,
      { email: "busy@b.co" },
      { ip: "10.4.0.99" },
    );
    expect(perEmail.status).toBe(429);
    expect(perEmail.headers.get("retry-after")).toBeTruthy();
    expect(sent).toHaveLength(3);

    // per IP: 5 in 15 minutes, whatever the address
    for (let i = 0; i < 5; i++) {
      expect(
        (await unlock(v.id, { email: `p${i}@b.co` }, { ip: "10.5.0.1" }))
          .status,
      ).toBe(200);
    }
    expect(
      (await unlock(v.id, { email: "p9@b.co" }, { ip: "10.5.0.1" })).status,
    ).toBe(429);
    expect(sent).toHaveLength(8);
    // another video is not affected
    const other = await readyVideo({ patch: { requireEmail: true } });
    expect(
      (await unlock(other.id, { email: "busy@b.co" }, { ip: "10.5.0.1" }))
        .status,
    ).toBe(200);
  });

  it("checks the password before sending anything", async () => {
    const v = await readyVideo({
      title: "Secret plan",
      patch: { requireEmail: true, password: "correct horse 9" },
    });

    expect((await unlock(v.id, { email: "a@b.co" })).status).toBe(401);
    expect(
      (await unlock(v.id, { email: "a@b.co", password: "wrong" })).status,
    ).toBe(401);
    expect(sent).toHaveLength(0);
    expect(await codeRows(v.id)).toHaveLength(0);

    const step1 = await unlock(v.id, {
      email: "a@b.co",
      password: "correct horse 9",
    });
    expect(await step1.json()).toEqual({ ok: false, needsCode: true });
    expect(sent).toHaveLength(1);
    // the title stays out of the mail for password-protected links
    expect(sent[0]!.text).not.toContain("Secret plan");

    // the code alone is not enough, and a wrong password does not burn an attempt
    expect(
      (await unlock(v.id, { email: "a@b.co", code: lastCode() })).status,
    ).toBe(401);
    expect(
      (
        await unlock(v.id, {
          email: "a@b.co",
          code: lastCode(),
          password: "wrong",
        })
      ).status,
    ).toBe(401);
    expect((await codeRows(v.id))[0]!.attempts).toBe(0);

    const ok = await unlock(v.id, {
      email: "a@b.co",
      code: lastCode(),
      password: "correct horse 9",
    });
    expect(ok.status).toBe(200);
    expect(await resolveViewer(v.id, cookieFrom(ok))).toMatchObject({
      state: "ok",
      emailVerified: true,
    });
  });

  it("does not ask for a code on password-only links", async () => {
    const v = await readyVideo({ patch: { password: "just a password 1" } });
    const res = await unlock(v.id, { password: "just a password 1" });
    expect(await res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
  });

  it("stops honouring an unverified cookie once verification is on", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    process.env.EMAIL_VERIFY = "off";
    const old = await unlock(v.id, { email: "a@b.co" });
    const cookie = cookieFrom(old);
    expect(await resolveViewer(v.id, cookie)).toMatchObject({
      state: "ok",
      emailVerified: false,
    });
    process.env.EMAIL_VERIFY = "console";
    expect(await resolveViewer(v.id, cookie)).toMatchObject({
      state: "gated",
      needsEmail: true,
    });
  });
});

describe("verification off", () => {
  beforeAll(() => {
    process.env.EMAIL_VERIFY = "off";
  });
  afterAll(() => {
    process.env.EMAIL_VERIFY = "console";
  });

  it("behaves as before: any typed address unlocks, unverified", async () => {
    const v = await readyVideo({ patch: { requireEmail: true } });
    const res = await unlock(v.id, { email: "Ada@Example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const cookie = cookieFrom(res);
    expect(await resolveViewer(v.id, cookie)).toMatchObject({
      state: "ok",
      email: "ada@example.com",
      emailVerified: false,
    });
    expect(sent).toHaveLength(0);
    expect(await codeRows(v.id)).toHaveLength(0);

    await eventsRoute(
      req("POST", `/api/v/${v.id}/events`, {
        cookie,
        json: {
          sessionId: "session-unverified-01",
          type: "start",
          positionSec: 0,
          watched: [[0, 5]],
        },
      }),
      ctx({ id: v.id }),
    );
    const row = await query<{ email_verified: boolean }>(
      `select email_verified from view_sessions where video_id = $1`,
      [v.id],
    );
    expect(row[0]!.email_verified).toBe(false);
  });
});
