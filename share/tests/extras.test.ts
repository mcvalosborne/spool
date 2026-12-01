import { afterEach, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { GET as captionsRoute } from "@/app/api/v/[id]/captions/route";
import { POST as commentsRoute } from "@/app/api/v/[id]/comments/route";
import { POST as eventsRoute } from "@/app/api/v/[id]/events/route";
import {
  GET as detailRoute,
  PATCH as patchRoute,
} from "@/app/api/v1/videos/[id]/route";
import { GET as cronRoute } from "@/app/api/cron/digest/route";
import { POST as notifyRoute } from "@/app/api/owner/notify/route";
import { POST as verifyRoute } from "@/app/api/owner/notify/verify/route";
import { getNotifySettings } from "@/lib/settings";
import { toWebVtt } from "@/lib/captions";
import { query } from "@/lib/db";
import { getVideo } from "@/lib/videos";
import { captureMail, type SentMail } from "@/lib/email";
import { composeNotice, runSummaryIfDue, sendDigest } from "@/lib/notify";
import { POST as testMailRoute } from "@/app/api/owner/notify/test/route";
import { notifySchema, summaryDue } from "@/lib/settings";
import { ownerCookie } from "@/lib/session";
import { ctx, readyVideo, req, TOKEN } from "./helpers";

const owner = () => ownerCookie().split(";")[0]!;
const patch = (id: string, json: unknown) =>
  patchRoute(
    req("PATCH", `/api/v1/videos/${id}`, {
      bearer: TOKEN(),
      origin: false,
      json,
    }),
    ctx({ id }),
  );

/** Notices are sent after the response; give them a moment. */
const settle = () => new Promise((r) => setTimeout(r, 60));

afterEach(async () => {
  captureMail(null);
  await query(`delete from settings where key <> 'notify_emails'`);
  await query(`delete from notices`);
});

describe("captions and chapters", () => {
  it("stores them from the Mac and serves WebVTT to viewers", async () => {
    const v = await readyVideo({ durationSec: 30 });
    const res = await patch(v.id, {
      captions: [
        [4, 6, "Second <b>line</b>"],
        [0.5, 3.25, "First line"],
        [7, 8, "   "],
      ],
      chapters: [
        [12, "Settings"],
        [0, "Intro"],
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      captionCount: number;
      chapters: [number, string][];
    };
    expect(body.captionCount).toBe(2);
    expect(body.chapters).toEqual([
      [0, "Intro"],
      [12, "Settings"],
    ]);

    const vtt = await captionsRoute(
      req("GET", `/api/v/${v.id}/captions`),
      ctx({ id: v.id }),
    );
    expect(vtt.status).toBe(200);
    expect(vtt.headers.get("content-type")).toContain("text/vtt");
    const text = await vtt.text();
    expect(text.startsWith("WEBVTT")).toBe(true);
    expect(text).toContain("00:00:00.500 --> 00:00:03.250\nFirst line");
    expect(text).toContain("Second &lt;b&gt;line&lt;/b&gt;");

    // null clears them
    await patch(v.id, { captions: null });
    expect(
      (
        await captionsRoute(
          req("GET", `/api/v/${v.id}/captions`),
          ctx({ id: v.id }),
        )
      ).status,
    ).toBe(404);
  });

  it("keeps captions behind the same gate as the video", async () => {
    const v = await readyVideo({ patch: { password: "letmein-123" } });
    await patch(v.id, { captions: [[0, 1, "Hi"]] });
    const res = await captionsRoute(
      req("GET", `/api/v/${v.id}/captions`),
      ctx({ id: v.id }),
    );
    expect(res.status).toBe(401);
  });

  it("writes valid cue times past an hour", () => {
    expect(toWebVtt([[3725.5, 3727, "Late"]])).toContain(
      "01:02:05.500 --> 01:02:07.000",
    );
  });
});

describe("call to action", () => {
  it("accepts only web links", async () => {
    const v = await readyVideo();
    expect(
      (await patch(v.id, { ctaLabel: "Book", ctaUrl: "javascript:alert(1)" }))
        .status,
    ).toBe(400);
    expect(
      (
        await patch(v.id, {
          ctaLabel: "Book a call",
          ctaUrl: "https://cal.example/me",
        })
      ).status,
    ).toBe(200);
  });

  it("counts a click once per viewing session", async () => {
    const v = await readyVideo({ durationSec: 20 });
    await patch(v.id, {
      ctaLabel: "Book a call",
      ctaUrl: "https://cal.example/me",
    });
    const send = (type: string) =>
      eventsRoute(
        req("POST", `/api/v/${v.id}/events`, {
          ip: "203.0.113.50",
          json: {
            sessionId: "cta-session-1234567890",
            type,
            positionSec: 3,
            watched: [[0, 3]],
          },
        }),
        ctx({ id: v.id }),
      );
    expect((await send("start")).status).toBe(200);
    await send("cta");
    await send("cta");
    const detail = await detailRoute(
      req("GET", `/api/v1/videos/${v.id}`, { bearer: TOKEN() }),
      ctx({ id: v.id }),
    );
    const body = (await detail.json()) as {
      stats: { ctaClicks: number };
      viewers: { ctaClicked: boolean }[];
    };
    expect(body.stats.ctaClicks).toBe(1);
    expect(body.viewers[0]?.ctaClicked).toBe(true);
  });

  it("doesn't count a click before play as a view", async () => {
    const v = await readyVideo({ durationSec: 20 });
    await eventsRoute(
      req("POST", `/api/v/${v.id}/events`, {
        ip: "203.0.113.51",
        json: { sessionId: "cta-only-session-1234567", type: "cta", positionSec: 0, watched: [] },
      }),
      ctx({ id: v.id }),
    );
    const detail = await detailRoute(req("GET", `/api/v1/videos/${v.id}`, { bearer: TOKEN() }), ctx({ id: v.id }));
    const body = (await detail.json()) as { stats: { views: number; uniqueViewers: number; ctaClicks: number } };
    expect(body.stats).toMatchObject({ views: 0, uniqueViewers: 0, ctaClicks: 1 });
  });
});

describe("owner emails", () => {
  // The address must be confirmed with a code once before notifications use it.
  beforeAll(async () => {
    const sent: SentMail[] = [];
    captureMail((m) => sent.push(m));
    const res = await notifyRoute(
      req("POST", "/api/owner/notify", { cookie: owner(), json: { email: "owner@example.com", mode: "off" } }),
      ctx({}),
    );
    const code = /Your code is (\d{6})/.exec(sent.at(-1)?.text ?? "")?.[1];
    if ((await res.json()).needsCode) {
      const ok = await verifyRoute(
        req("POST", "/api/owner/notify/verify", { cookie: owner(), json: { email: "owner@example.com", code } }),
        ctx({}),
      );
      expect(ok.status).toBe(200);
    }
    captureMail(null);
  });

  async function turnOn(mode: "each" | "daily" | "weekly", extra: Record<string, unknown> = {}) {
    const res = await notifyRoute(
      req("POST", "/api/owner/notify", {
        cookie: owner(),
        json: { email: "owner@example.com", mode, ...extra },
      }),
      ctx({}),
    );
    expect(res.status).toBe(200);
  }

  const watch = (
    id: string,
    session: string,
    upTo: number,
    type = "progress",
  ) =>
    eventsRoute(
      req("POST", `/api/v/${id}/events`, {
        ip: "203.0.113.60",
        json: {
          sessionId: session,
          type,
          positionSec: upTo,
          watched: [[0, upTo]],
        },
      }),
      ctx({ id }),
    );

  it("needs the owner to change the settings", async () => {
    const res = await notifyRoute(
      req("POST", "/api/owner/notify", {
        json: { email: "x@example.com", mode: "each" },
      }),
      ctx({}),
    );
    expect(res.status).toBe(401);
  });

  it("emails once for halfway, once for the end, and for comments", async () => {
    process.env.PUBLIC_BASE_URL = "https://share.example.com";
    onTestFinished(() => { delete process.env.PUBLIC_BASE_URL; });
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("each");
    const v = await readyVideo({
      durationSec: 20,
      title: "Quarterly demo",
      patch: { allowComments: true },
    });

    await watch(v.id, "notify-session-123456789", 4);
    await settle();
    expect(mail).toHaveLength(0);
    await watch(v.id, "notify-session-123456789", 11);
    await watch(v.id, "notify-session-123456789", 12);
    await settle();
    expect(mail.map((m) => m.subject)).toEqual([
      'Someone watched half of "Quarterly demo"',
    ]);

    await watch(v.id, "notify-session-123456789", 20, "end");
    await settle();
    expect(mail[1]?.subject).toBe(
      'Someone watched "Quarterly demo" to the end',
    );
    expect(mail[1]?.text).toContain(`/dashboard/${v.id}`);

    await commentsRoute(
      req("POST", `/api/v/${v.id}/comments`, {
        ip: "203.0.113.61",
        json: { name: "Priya", body: "Love this", atSec: 5, kind: "comment" },
      }),
      ctx({ id: v.id }),
    );
    await settle();
    expect(mail[2]?.subject).toBe(
      'Priya commented on "Quarterly demo" at 0:05',
    );
    expect(mail[2]?.text).toContain("Love this");
    expect(mail.every((m) => m.to === "owner@example.com")).toBe(true);
  });

  it("holds everything for one daily summary in daily mode", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("daily");
    const v = await readyVideo({ durationSec: 10, title: "Walkthrough" });
    await watch(v.id, "digest-session-a-1234567", 10, "end");
    await watch(v.id, "digest-session-b-1234567", 6);
    await settle();
    expect(mail).toHaveLength(0);

    const result = await sendDigest("http://spool.test");
    expect(result.sent).toBe(3);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).toBe("Spool: 3 viewing updates");
    expect(mail[0]?.text).toContain('Someone watched "Walkthrough" to the end');
    expect((await sendDigest("http://spool.test")).sent).toBe(0);
  });

  it("only lets Vercel Cron run the digest", async () => {
    process.env.CRON_SECRET = "cron-secret-for-tests-123";
    try {
      expect(
        (await cronRoute(req("GET", "/api/cron/digest"), ctx({}))).status,
      ).toBe(401);
      const ok = await cronRoute(
        req("GET", "/api/cron/digest", {
          headers: { authorization: "Bearer cron-secret-for-tests-123" },
        }),
        ctx({}),
      );
      expect(ok.status).toBe(200);
    } finally {
      delete process.env.CRON_SECRET;
    }
  });

  it("only records the events the owner ticked", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("each", { kinds: ["finished", "comment"] });
    const v = await readyVideo({ durationSec: 20, title: "Picky" });
    await watch(v.id, "kinds-session-1234567890", 12);
    await settle();
    expect(mail).toHaveLength(0);
    await watch(v.id, "kinds-session-1234567890", 20, "end");
    await settle();
    expect(mail.map((m) => m.subject)).toEqual(['Someone watched "Picky" to the end']);
  });

  it("reads settings saved before the schedule existed", () => {
    const old = notifySchema.parse({ email: "a@example.com", mode: "daily" });
    expect(old).toMatchObject({ hour: 9, weekday: 1, timeZone: "Europe/London", kinds: ["comment", "finished", "half"] });
    expect(notifySchema.safeParse({ email: "", mode: "off", timeZone: "Mars/Olympus" }).success).toBe(false);
  });

  it("sends the summary at the chosen hour and day in the owner's time zone", () => {
    const daily = notifySchema.parse({ email: "a@example.com", mode: "daily", hour: 9, timeZone: "America/New_York" });
    // 14:00 UTC on Mon 30 Nov 2026 is 09:00 in New York
    expect(summaryDue(daily, new Date("2026-11-30T14:10:00Z"))).toBe(true);
    expect(summaryDue(daily, new Date("2026-11-30T09:10:00Z"))).toBe(false);
    const weekly = notifySchema.parse({ email: "a@example.com", mode: "weekly", hour: 9, weekday: 1, timeZone: "Europe/London" });
    expect(summaryDue(weekly, new Date("2026-11-30T09:05:00Z"))).toBe(true); // Monday
    expect(summaryDue(weekly, new Date("2026-12-01T09:05:00Z"))).toBe(false); // Tuesday
    expect(summaryDue({ ...weekly, mode: "off" }, new Date("2026-11-30T09:05:00Z"))).toBe(false);
  });

  it("runs the hourly job once a day, only when due", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("daily", { hour: 9, timeZone: "Europe/London", kinds: ["finished"] });
    const v = await readyVideo({ durationSec: 10, title: "Hourly" });
    await watch(v.id, "hourly-session-a-1234567", 10, "end");
    await settle();
    expect((await runSummaryIfDue("http://spool.test", new Date("2026-11-30T08:00:00Z"))).due).toBe(false);
    expect((await runSummaryIfDue("http://spool.test", new Date("2026-11-30T09:00:00Z"))).sent).toBe(1);
    await watch(v.id, "hourly-session-b-1234567", 10, "end");
    await settle();
    // a repeat call in the same day sends nothing more
    expect((await runSummaryIfDue("http://spool.test", new Date("2026-11-30T09:40:00Z"))).sent).toBe(0);
    expect((await runSummaryIfDue("http://spool.test", new Date("2026-12-01T09:00:00Z"))).sent).toBe(1);
    expect(mail).toHaveLength(2);
  });

  it("doesn't call a skip to the end watching to the end", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("each", { kinds: ["finished"] });
    const v = await readyVideo({ durationSec: 20, title: "Skipped" });
    await watch(v.id, "skip-session-a-123456789", 1, "end");
    await settle();
    expect(mail).toHaveLength(0);
    await watch(v.id, "skip-session-b-123456789", 19, "end");
    await settle();
    expect(mail).toHaveLength(1);
  });

  it("leaves links out of emails when PUBLIC_BASE_URL isn't set", async () => {
    const v = await readyVideo({ durationSec: 20, title: "No base" });
    const mail = composeNotice((await getVideo(v.id))!, "finished", {}, null);
    expect(mail.text).not.toContain("http");
    expect(mail.text).toContain("Change these emails on your dashboard.");
  });

  it("ignores location headers when not running on Vercel", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("each", { kinds: ["finished"] });
    const v = await readyVideo({ durationSec: 10, title: "Forged" });
    await eventsRoute(
      req("POST", `/api/v/${v.id}/events`, {
        ip: "203.0.113.61",
        headers: { "x-vercel-ip-city": "Phishville" },
        json: { sessionId: "forged-session-123456789", type: "end", positionSec: 10, watched: [[0, 10]] },
      }),
      ctx({ id: v.id }),
    );
    await settle();
    expect(mail).toHaveLength(1);
    expect(mail[0]?.subject).not.toContain("Phishville");
  });

  it("sends later the same day when the chosen hour was missed", () => {
    const london = notifySchema.parse({ email: "a@example.com", mode: "daily", hour: 1, timeZone: "Europe/London" });
    // 29 Mar 2026: clocks jump from 01:00 to 02:00, so 01:xx never happens
    expect(summaryDue(london, new Date("2026-03-29T01:30:00Z"))).toBe(true); // 02:30 BST
    const kolkata = notifySchema.parse({ email: "a@example.com", mode: "daily", hour: 9, timeZone: "Asia/Kolkata" });
    expect(summaryDue(kolkata, new Date("2026-11-30T03:00:00Z"))).toBe(false); // 08:30 IST
    expect(summaryDue(kolkata, new Date("2026-11-30T03:30:00Z"))).toBe(true); // 09:00 IST
  });

  it("tries the summary again in the next hour when sending fails", async () => {
    await turnOn("daily", { hour: 9, timeZone: "Europe/London", kinds: ["finished"] });
    const v = await readyVideo({ durationSec: 10, title: "Retry" });
    await watch(v.id, "retry-session-a-12345678", 10, "end");
    await settle();
    captureMail(() => {
      throw new Error("Resend is down");
    });
    await expect(runSummaryIfDue("http://spool.test", new Date("2026-11-30T09:00:00Z"))).rejects.toThrow("Resend is down");
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    expect((await runSummaryIfDue("http://spool.test", new Date("2026-11-30T10:00:00Z"))).sent).toBe(1);
    expect(mail).toHaveLength(1);
  });

  it("doesn't let a big summary use up the hourly cap", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("each", { kinds: ["comment", "finished"] });
    const v = await readyVideo({ durationSec: 10, title: "Busy" });
    for (let i = 0; i < 15; i++) {
      await query(`insert into notices (video_id, kind, ref, detail) values ($1, 'finished', $2, '{}'::jsonb)`, [v.id, `held-${i}`]);
    }
    expect((await sendDigest("http://spool.test")).sent).toBe(15);
    await watch(v.id, "after-digest-session-1234", 10, "end");
    await settle();
    expect(mail).toHaveLength(2);
  });

  it("sends a test email to the saved address", async () => {
    const mail: SentMail[] = [];
    captureMail((m) => mail.push(m));
    await turnOn("daily");
    const res = await testMailRoute(req("POST", "/api/owner/notify/test", { cookie: owner(), json: {} }), ctx({}));
    expect(res.status).toBe(200);
    expect(mail[0]).toMatchObject({ to: "owner@example.com", subject: "Spool test email" });
    const anon = await testMailRoute(req("POST", "/api/owner/notify/test", { json: {} }), ctx({}));
    expect(anon.status).toBe(401);
  });

  it("points replies at the viewer when their email is known, and says so otherwise", async () => {
    const v = (await getVideo((await readyVideo({ title: "Reply test" })).id))!;
    const known = composeNotice(v, "comment", { name: "Ada", email: "ada@example.com", body: "Nice" }, "http://spool.test");
    expect(known.replyTo).toBe("ada@example.com");
    expect(known.text).toContain("Reply to this email to write to Ada.");
    const anon = composeNotice(v, "finished", {}, "http://spool.test");
    expect(anon.replyTo).toBeUndefined();
    expect(anon.text).toContain("Replies to this address aren't read.");
    const odd = composeNotice(v, "finished", { email: "bad\naddress" }, "http://spool.test");
    expect(odd.replyTo).toBeUndefined();
  });
});

describe("confirming the notification address", () => {
  const save = (email: string) =>
    notifyRoute(req("POST", "/api/owner/notify", { cookie: owner(), json: { email, mode: "daily" } }), ctx({}));
  const verify = (email: string, code: string) =>
    verifyRoute(req("POST", "/api/owner/notify/verify", { cookie: owner(), json: { email, code } }), ctx({}));

  it("keeps the old address until the code for the new one is entered", async () => {
    const sent: SentMail[] = [];
    captureMail((m) => sent.push(m));
    onTestFinished(() => captureMail(null));
    const before = (await getNotifySettings()).email;
    const res = await save("new-address@example.com");
    expect(await res.json()).toMatchObject({ needsCode: true, pendingEmail: "new-address@example.com", email: before });
    expect((await getNotifySettings()).email).toBe(before);
    expect(sent.at(-1)!.to).toBe("new-address@example.com");
    const code = /Your code is (\d{6})/.exec(sent.at(-1)!.text)![1]!;

    const wrong = await verify("new-address@example.com", code === "000000" ? "111111" : "000000");
    expect(wrong.status).toBe(400);
    expect((await verify("other@example.com", code)).status).toBe(400);
    expect((await verify("new-address@example.com", code)).status).toBe(200);
    expect((await getNotifySettings()).email).toBe("new-address@example.com");

    // Confirmed once: saving it again needs no code.
    expect(await (await save("new-address@example.com")).json()).toMatchObject({ needsCode: false });
  });

  it("locks the code after five wrong tries", async () => {
    const sent: SentMail[] = [];
    captureMail((m) => sent.push(m));
    onTestFinished(() => captureMail(null));
    await save("locked@example.com");
    const code = /Your code is (\d{6})/.exec(sent.at(-1)!.text)![1]!;
    const bad = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) await verify("locked@example.com", bad);
    const res = await verify("locked@example.com", code);
    expect(((await res.json()) as { error: string }).error).toBe("code_locked");
  });
});
