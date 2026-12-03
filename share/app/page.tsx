import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { CompareTable } from "@/components/compare-table";
import { SpoolMark } from "@/components/icons";
import { DownloadButton, SiteHeader } from "@/components/site-header";
import { LandingTabs, type LandingTab } from "@/components/landing-tabs";
import { redirect } from "next/navigation";
import { BrandHome } from "@/components/brand-home";
import { getBrand, isBranded } from "@/lib/brand";
import { env } from "@/lib/env";
import { getRepoInfo } from "@/lib/github";
import { COMPARE_NOTE, COMPARISONS, FAQ, TIP_URL } from "@/lib/marketing";
import { supporterCount } from "@/lib/supporters";
import { isOwnerPage } from "@/lib/page-context";

export const dynamic = "force-dynamic";

const LANDING: Metadata = {
  title: "Spool · Screen recordings that look edited",
  description:
    "A Mac app for polished screen recordings: automatic zooms, backgrounds, a movable camera bubble, transcript editing, and share links that show who watched.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/" },
  openGraph: {
    title: "Spool · Screen recordings that look edited",
    description:
      "A free Mac recorder with automatic zooms, and share links on your own domain that show who watched.",
    type: "website",
    images: [
      {
        url: "/landing/hero.jpg",
        width: 1920,
        height: 1080,
        alt: "A screen recording made with Spool",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
};

export async function generateMetadata(): Promise<Metadata> {
  const b = await getBrand();
  if (!isBranded(b)) return LANDING;
  const title = b.name ? `Videos from ${b.name}` : "Shared videos";
  return {
    title,
    robots: { index: false, follow: false },
    ...(b.logo ? { icons: { icon: b.logo } } : {}),
  };
}

const BACKGROUNDS: LandingTab[] = [
  ["Aurora", "aurora"],
  ["Ember", "ember"],
  ["Lagoon", "lagoon"],
  ["Sky", "sky"],
  ["Paper", "paper"],
  ["Graphite", "graphite"],
].map(([label = "", id = ""]): LandingTab => ({
  label,
  src: `/landing/bg-${id}.jpg`,
  width: 1600,
  height: 900,
  alt: `A recording on the ${label} background`,
}));

const SHAPES: LandingTab[] = [
  {
    label: "Wide 16:9",
    src: "/landing/aspect-16x9.jpg",
    width: 1600,
    height: 900,
    caption: "Presentations, YouTube and docs.",
  },
  {
    label: "Classic 4:3",
    src: "/landing/aspect-4x3.jpg",
    width: 1440,
    height: 1080,
    caption: "Slides and course platforms.",
  },
  {
    label: "Square 1:1",
    src: "/landing/aspect-1x1.jpg",
    width: 1080,
    height: 1080,
    caption: "LinkedIn and X posts.",
  },
  {
    label: "Vertical 9:16",
    src: "/landing/aspect-9x16.jpg",
    width: 1080,
    height: 1920,
    caption: "Stories, Reels and Shorts.",
  },
].map((t) => ({ ...t, alt: `The same recording in ${t.label}` }));

/** A transcript as the editor shows it: words, struck-out filler words and removed pauses. */
const TRANSCRIPT: { w: string; cut?: boolean; pause?: boolean }[] = [
  { w: "So" },
  { w: "um,", cut: true },
  { w: "this" },
  { w: "is" },
  { w: "the" },
  { w: "new" },
  { w: "reports" },
  { w: "page." },
  { w: "1.8s pause", pause: true },
  { w: "You" },
  { w: "click" },
  { w: "like,", cut: true },
  { w: "New" },
  { w: "report," },
  { w: "give" },
  { w: "it" },
  { w: "a" },
  { w: "name," },
  { w: "uh,", cut: true },
  { w: "and" },
  { w: "pick" },
  { w: "what" },
  { w: "it" },
  { w: "tracks." },
  { w: "2.4s pause", pause: true },
  { w: "That's" },
  { w: "it." },
];

function Point({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <p className="lp-point">
      <b>{title}</b> {children}
    </p>
  );
}

function publicOrigin(): string {
  return (env().publicBaseUrl ?? "https://spool.cam").replace(/\/+$/, "");
}

/** SoftwareApplication and FAQPage structured data for the landing page. `<` is escaped for the script tag. */
function structuredData(origin: string): string {
  const data = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Spool",
      url: `${origin}/`,
      downloadUrl: `${origin}/download`,
      applicationCategory: "MultimediaApplication",
      operatingSystem: "macOS 15 or later",
      description: LANDING.description,
      license: "https://opensource.org/licenses/MIT",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      image: `${origin}/landing/hero.jpg`,
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export default async function Home() {
  const [owner, brand] = await Promise.all([isOwnerPage(), getBrand()]);
  // A white-labelled site shows its own front door, or sends visitors to the brand's site, instead of the Spool landing page.
  if (!owner && brand.redirectRoot && brand.homeUrl) redirect(brand.homeUrl);
  if (isBranded(brand))
    return <BrandHome b={brand} owner={owner} ownerName={env().ownerName} />;
  // The self-hosting guide lives on GitHub; link it only once the repository is public.
  const [repo, supporters] = await Promise.all([
    getRepoInfo(),
    TIP_URL ? supporterCount() : null,
  ]);
  const account = owner
    ? { href: "/dashboard", label: "Dashboard" }
    : { href: "/login", label: "Sign in" };
  return (
    <div className="lp">
      <SiteHeader home account={account} />
      <script
        type="application/ld+json"
        // Facts for search engines and AI assistants; the FAQ text matches the visible section.
        dangerouslySetInnerHTML={{ __html: structuredData(publicOrigin()) }}
      />

      <main>
        <section className="lp-hero">
          <p className="lp-eyebrow">For Mac</p>
          <h1>Polished screen recordings. Free.</h1>
          <p className="lp-lede">
            Zooms follow your clicks. Share from your own domain and see who
            watched, and where they stopped.
          </p>
          <div className="lp-cta">
            <DownloadButton />
            <p className="lp-fine">
              Free for work too · Open source · macOS 15 or later · Apple
              silicon
            </p>
            {TIP_URL && (
              <p className="lp-fine lp-hero-tip">
                No subscription. If it saves you one,{" "}
                <a href="#tip">chip in what you like</a>.
              </p>
            )}
          </div>
          <div className="lp-stage">
            <div className="lp-glow" aria-hidden="true" />
            <video
              className="lp-hero-video"
              src="/landing/hero.mp4"
              poster="/landing/hero.jpg"
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              width={1920}
              height={1080}
              aria-label="A screen recording made with Spool, zooming in on each click"
            />
          </div>
          <p className="lp-stage-note">
            Rendered by Spool. The zooms follow each click on their own.
          </p>
        </section>

        <section className="lp-section" id="compare">
          <p className="lp-eyebrow">Compare</p>
          <h2>One app instead of two subscriptions.</h2>
          <p className="lp-sub">
            Most teams pay for a polished recorder and a separate sharing tool.
            Spool does both.
          </p>
          <CompareTable />
          <p className="lp-fine lp-compare-note">{COMPARE_NOTE}</p>
        </section>

        <section className="lp-section" id="tour">
          <p className="lp-eyebrow">Tour</p>
          <h2>See all of it in under two minutes.</h2>
          <p className="lp-sub">
            Recording, editing by text, captions, camera layouts and the share
            page, start to finish. No sound needed.
          </p>
          <div className="lp-shot">
            <video
              className="lp-hero-video"
              src="/landing/tour.mp4"
              poster="/landing/tour.jpg"
              controls
              playsInline
              preload="none"
              width={1920}
              height={1080}
              aria-label="A silent tour of Spool, under two minutes. Each feature is named on screen."
            />
          </div>
        </section>

        <section className="lp-section" id="style">
          <p className="lp-eyebrow">Style</p>
          <h2>Looks good before you touch it.</h2>
          <p className="lp-sub">
            Every recording lands on a soft background with padding, rounded
            corners and a shadow. Pick a look once, save it as your default, and
            every video matches.
          </p>
          <LandingTabs tabs={BACKGROUNDS} />
          <div className="lp-points">
            <Point title="Zooms on clicks.">
              Spool zooms in where you click and follows the pointer.
            </Point>
            <Point title="Your face, your way.">
              Camera, screen and sound are separate tracks, so the bubble can
              move or hide after you record.
            </Point>
            <Point title="Save as default.">
              Your style carries over to every new recording.
            </Point>
          </div>
        </section>

        <section className="lp-section">
          <p className="lp-eyebrow">Any shape</p>
          <h2>One recording. Every shape.</h2>
          <p className="lp-sub">
            Switch the canvas after recording. The zooms re-aim for the new
            shape.
          </p>
          <LandingTabs tabs={SHAPES} frameClass="lt-frame-dark" />
        </section>

        <section className="lp-section" id="edit">
          <p className="lp-eyebrow">Edit by text</p>
          <h2>Delete a word. It&apos;s gone from the video.</h2>
          <p className="lp-sub">
            Spool transcribes on your Mac, with nothing uploaded. Edit the text
            and the video follows. One click removes every pause and filler
            word.
          </p>
          <div
            className="lp-transcript"
            aria-label="Example transcript with filler words and pauses removed"
          >
            <div className="lp-transcript-bar">
              <span>Transcript</span>
              <span className="lp-chip">Remove pauses</span>
              <span className="lp-chip">Remove filler words</span>
            </div>
            <p>
              {TRANSCRIPT.map((t, i) =>
                t.pause ? (
                  <span key={i} className="lp-pause">
                    {t.w}
                  </span>
                ) : (
                  <span
                    key={i}
                    className={t.cut ? "lp-word lp-cut" : "lp-word"}
                  >
                    {t.w}
                  </span>
                ),
              )}
            </p>
          </div>
        </section>

        <section className="lp-section" id="share">
          <p className="lp-eyebrow">Share</p>
          <h2>Send a link, not a file.</h2>
          <p className="lp-sub">
            One click exports a small file, uploads it to your share site and
            copies the link. Viewers watch in the browser and leave comments
            pinned to the moment.
          </p>
          <div className="lp-shot">
            <Image
              src="/landing/viewer.jpg"
              alt="The page a viewer sees: the video, comments pinned to times, reactions and playback speed"
              width={1600}
              height={888}
              sizes="(max-width: 1100px) 100vw, 1040px"
            />
          </div>
          <div className="lp-points">
            <Point title="Private by default.">
              Add a password, ask for the viewer&apos;s email, set an expiry
              date or switch the link off.
            </Point>
            <Point title="Comments at the moment.">
              Viewers pin comments and reactions to a time in the video.
            </Point>
            <Point title="Folders.">
              Sort recordings into folders. The Mac app and the site stay in
              step.
            </Point>
            <Point title="Away from your Mac?">
              Record a screen or tab from your share site&apos;s dashboard. Same
              links, same viewer stats.
            </Point>
          </div>
        </section>

        <section className="lp-section">
          <p className="lp-eyebrow">Insights</p>
          <h2>Know who watched, and where they stopped.</h2>
          <p className="lp-sub">
            See each viewer, how much they watched and where people dropped off,
            so you know what to tighten next time. No paid plan needed.
          </p>
          <div className="lp-shot">
            <Image
              src="/landing/dashboard.jpg"
              alt="The dashboard for one video: views, average watched, a drop-off chart and a table of viewers"
              width={1600}
              height={1118}
              sizes="(max-width: 1100px) 100vw, 1040px"
            />
          </div>
        </section>

        <section className="lp-section" id="yours">
          <p className="lp-eyebrow">Free and yours</p>
          <h2>Send a link that&apos;s yours.</h2>
          <p className="lp-sub">
            Host the share site yourself and every link carries your domain,
            your logo and your colours. Viewers see your company, not ours. Make
            a video public and its transcript helps people find it in search, or
            embed it on your own pages.
          </p>
          <div className="lp-shot">
            <Image
              src="/landing/branded.jpg"
              alt="A share page with a made-up brand: its own logo, colours and font in place of Spool's"
              width={1600}
              height={833}
              sizes="(max-width: 1100px) 100vw, 1040px"
            />
          </div>
          <div className="lp-points">
            <Point title="Free.">
              No plan, no seat price, no watermark. MIT licensed.
            </Point>
            <Point title="Your domain.">
              Links look like videos.yourcompany.com/v/…, on hosting you
              control.
            </Point>
            <Point title="Your brand.">
              Set the logo, colours and font in the dashboard, or have Claude
              set them through the MCP connector.
            </Point>
          </div>
          {repo && (
            <p className="lp-fine lp-yours-link">
              <a href={`${repo.url}/blob/main/docs/self-hosting.md`}>
                How to host it yourself →
              </a>
            </p>
          )}
        </section>

        <section className="lp-section" id="claude">
          <p className="lp-eyebrow">MCP connector</p>
          <h2>Run your videos from Claude.</h2>
          <p className="lp-sub">
            Your share site comes with an MCP connector. Add it to Claude and
            ask who watched, what was said, or for embed code, and change links
            without opening the dashboard.
          </p>
          <div
            className="lp-chat"
            role="img"
            aria-label="An example conversation where Claude reports who finished a video, makes it public and returns embed code"
          >
            <div className="lp-chat-user">
              Who finished the Northlight onboarding video this week? Make it
              public and give me embed code for our blog.
            </div>
            <div className="lp-chat-tools" aria-hidden="true">
              <span>activity_summary</span>
              <span>get_video</span>
              <span>update_video</span>
              <span>get_embed_code</span>
            </div>
            <div className="lp-chat-reply">
              <p>
                14 people watched <b>Northlight onboarding</b> this week and 9
                finished it. Most who left did so at 2:40, on the pricing slide.
              </p>
              <p>
                It&apos;s public now, with the description &ldquo;A five-minute
                tour of Northlight for new customers.&rdquo; Here&apos;s the
                code for your blog. It includes the transcript, so the post gets
                the search credit:
              </p>
              <pre className="lp-chat-code">{`<iframe src="https://videos.northlight.co/v/k3Fq…/embed"
  title="Northlight onboarding" allowfullscreen></iframe>
<details><summary>Transcript</summary>…</details>`}</pre>
            </div>
            <p className="lp-chat-note">Example conversation</p>
          </div>
          <div className="lp-points">
            <Point title="Ask in plain words.">
              Who watched, where they stopped, what the comments say, what was
              said at 3:10.
            </Point>
            <Point title="Change links by asking.">
              Make a video public, add a password or expiry, set the button,
              turn a link off.
            </Point>
            <Point title="Brand from your design system.">
              Claude reads your Claude Design system and sets the logo, colours
              and font on every share page.
            </Point>
          </div>
          <p className="lp-fine lp-yours-link">
            Add <code>videos.yourcompany.com/api/mcp</code> as a connector in
            Claude, or any app that speaks MCP.
            {repo && (
              <>
                {" "}
                <a href={`${repo.url}/blob/main/docs/mcp.md`}>Set it up →</a>
              </>
            )}
          </p>
        </section>

        <section className="lp-section lp-private">
          <h2>Your recordings stay on your Mac.</h2>
          <div className="lp-points">
            <Point title="Local first.">
              Recordings live in your Movies folder. Nothing leaves until you
              share.
            </Point>
            <Point title="On-device transcripts.">
              Speech is turned into text on your Mac.
            </Point>
            <Point title="Your own share site.">
              Links are hosted on a site you control.
            </Point>
          </div>
        </section>

        <section className="lp-section lp-faq" id="faq">
          <p className="lp-eyebrow">Questions</p>
          <h2>Good to know.</h2>
          <dl className="lp-faq-list">
            {FAQ.map((f) => (
              <div key={f.q}>
                <dt>{f.q}</dt>
                <dd>{f.a}</dd>
              </div>
            ))}
          </dl>
          <p className="lp-fine">
            Compare in detail:{" "}
            {COMPARISONS.map((c, i) => (
              <span key={c.slug}>
                {i > 0 && " · "}
                <Link href={`/vs/${c.slug}`}>{c.title}</Link>
              </span>
            ))}
          </p>
        </section>

        {TIP_URL && (
          <section className="lp-section lp-tip" id="tip">
            <div>
              <h2>Chip in, if you like.</h2>
              <p className="lp-sub">
                Spool is free and stays free. If it saves you a subscription,
                you can chip in whatever it&apos;s worth to you. It pays for the
                Apple developer account and keeps updates coming.
              </p>
              {supporters !== null && (
                <p className="lp-tip-count">
                  Chipped in by {supporters.toLocaleString("en-GB")} people so
                  far
                </p>
              )}
              <a className="btn btn-primary" href={TIP_URL}>
                Chip in
              </a>
              <p className="lp-fine">
                Pay what you want, by card or Apple Pay through Stripe. Nothing
                is locked behind it.
              </p>
            </div>
            <div className="lp-tipcard" aria-hidden="true">
              <div className="lp-tipcard-head">SPOOL</div>
              <div className="lp-tipcard-row">
                <span>Recording and editing</span>
                <span>$0.00</span>
              </div>
              <div className="lp-tipcard-row">
                <span>Share site</span>
                <span>$0.00</span>
              </div>
              <div className="lp-tipcard-row">
                <span>Updates</span>
                <span>$0.00</span>
              </div>
              <div className="lp-tipcard-row lp-tipcard-total">
                <span>Tip</span>
                <span>up to you</span>
              </div>
            </div>
          </section>
        )}

        <section className="lp-final">
          <SpoolMark size={34} />
          <h2>Make your next recording look edited.</h2>
          <DownloadButton />
          <p className="lp-fine">
            Free for work too · Open source · macOS 15 or later · Apple silicon
          </p>
        </section>
      </main>

      <footer className="lp-foot">
        <span className="wordmark">
          <SpoolMark size={16} />
          Spool
        </span>
        <span className="lp-foot-links">
          {TIP_URL && <a href="#tip">Chip in</a>}
          <Link href={account.href}>
            {owner ? "Dashboard" : "Owner sign in"}
          </Link>
        </span>
      </footer>
    </div>
  );
}
