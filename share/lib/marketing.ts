/**
 * Facts the landing page, the comparison pages, llms.txt and the structured data all share, so
 * they never disagree. Prices were checked on each vendor's pricing page; update CHECKED with them.
 */

export const CHECKED = "December 2026";

/**
 * Pay-what-you-want Stripe page for supporting Spool. spool.cam/tip forwards here, and the Mac app
 * links to spool.cam/tip, so this can change without an app release. Empty hides every "Chip in".
 */
export const TIP_URL = "https://buy.stripe.com/7sY28tdwPfRJ0Psef8asg00";

export const COMPARE_COLS = [
  "Auto zooms",
  "Viewer analytics",
  "Your domain",
  "Per month",
];

export const COMPARE: {
  name: string;
  us?: boolean;
  cells: (boolean | string)[];
}[] = [
  {
    name: "Screen Studio",
    cells: [true, "Basic", "screen.studio links", "$29"],
  },
  { name: "Loom Business", cells: [false, true, false, "$18 per creator"] },
  { name: "Cap Pro", cells: [true, true, true, "$12 per creator"] },
  { name: "Spool", us: true, cells: [true, true, true, "$0"] },
];

export const COMPARE_NOTE = `Prices from each app's pricing page, ${CHECKED}. Spool's share site runs on your own hosting.`;

/** Shown on the landing page and repeated as FAQ structured data: the two must match word for word. */
export const FAQ: { q: string; a: string }[] = [
  {
    q: "Is Spool free?",
    a: "Yes. The Mac app is free and open source under the MIT licence, with no watermark and no per-person seats. The share site runs on hosting you choose: a personal site fits in free plans, and a company site usually costs about $20 to $30 a month in hosting for the whole team.",
  },
  {
    q: "Do I need to host anything?",
    a: "Only to share links. Recording, editing and exporting work as soon as you install the app. Share links come from your own share site, which takes about half an hour to set up.",
  },
  {
    q: "How is Spool different from Loom?",
    a: "Loom hosts your videos and charges per creator: Loom Business is $18 per creator a month. Spool adds automatic zooms and editing on your Mac, and your links and viewer data live on your own domain.",
  },
  {
    q: "How is Spool different from Screen Studio?",
    a: "Screen Studio makes polished recordings for $29 a month on monthly billing and shares them as screen.studio links. Spool makes similar polished recordings and adds a share site you own, with viewer analytics.",
  },
  {
    q: "What do viewers need?",
    a: "A web browser. Viewers don't need an account or an app.",
  },
  {
    q: "What does Spool show about viewers?",
    a: "Views, who watched when you ask for an email, how far each person got, where people stop, comments pinned to moments, and clicks on your call-to-action button.",
  },
  {
    q: "Which Macs does it run on?",
    a: "Macs with macOS 15 or later.",
  },
  {
    q: "Can AI assistants use my videos?",
    a: "Yes. The share site has an MCP connector, so Claude and other AI apps can search your transcripts, check who watched and change link settings.",
  },
];

export interface Comparison {
  slug: string;
  name: string;
  title: string;
  description: string;
  summary: string;
  rows: Array<[string, string, string]>;
  them: string[];
  us: string[];
}

/** "Spool vs X" pages. Honest about when the other app is the better choice. */
export const COMPARISONS: Comparison[] = [
  {
    slug: "loom",
    name: "Loom",
    title: "Spool vs Loom",
    description:
      "A free Mac recorder with automatic zooms and links on your own domain, compared with Loom's hosted video messaging.",
    summary:
      "Loom is hosted video messaging: install, record, send. Spool is a free Mac app that makes recordings look edited, then shares them from a site you own, with the viewer data on your domain.",
    rows: [
      [
        "Price",
        "$18 per creator a month (Business)",
        "Free app; you pay your own hosting",
      ],
      ["Automatic zooms on clicks", "No", "Yes"],
      ["Edit by deleting words", "Yes", "Yes, on your Mac"],
      ["Who watched and where they stopped", "Yes", "Yes"],
      ["Links on your own domain", "No", "Yes"],
      ["Your logo and colours on share pages", "Paid plans", "Yes"],
      [
        "Works on Windows, in Chrome and on phones",
        "Yes",
        "Mac app; browser recording on any computer",
      ],
      ["Set-up", "None", "About half an hour for the share site"],
    ],
    them: [
      "Your team records on Windows, Chromebooks or phones.",
      "You want nothing to set up or maintain.",
      "You rely on Loom's workspace features for large teams.",
    ],
    us: [
      "You record demos on a Mac and want them to look edited without editing.",
      "You want links, viewer data and branding on your own domain.",
      "You'd rather not pay per creator.",
    ],
  },
  {
    slug: "screen-studio",
    name: "Screen Studio",
    title: "Spool vs Screen Studio",
    description:
      "Two Mac recorders with automatic zooms. Spool is free and adds a share site you own with viewer analytics.",
    summary:
      "Both make Mac screen recordings look edited, with zooms that follow your clicks. Screen Studio is a paid app with its own links. Spool is free and open source, and shares from a site you own that shows who watched.",
    rows: [
      [
        "Price",
        "$29 a month on monthly billing",
        "Free app; you pay your own hosting",
      ],
      ["Automatic zooms on clicks", "Yes", "Yes"],
      ["Backgrounds, camera bubble, shapes", "Yes", "Yes"],
      ["Edit by deleting words", "Not checked", "Yes, on your Mac"],
      ["Share links", "screen.studio links", "Your own domain"],
      [
        "Viewer analytics",
        "Basic",
        "Who watched, where they stopped, comments, clicks",
      ],
      ["Open source", "No", "Yes, MIT licence"],
      ["Set-up", "None", "About half an hour for the share site"],
    ],
    them: [
      "You want a mature, polished editor and nothing to host.",
      "Viewer data isn't important to you.",
    ],
    us: [
      "You want to see who watched and where they stopped.",
      "You want links and branding on your own domain.",
      "You want it free and open source.",
    ],
  },
];

/** What the site is, in plain text for AI assistants (served at /llms.txt). */
export function llmsTxt(origin: string, repoUrl: string): string {
  const faq = FAQ.map((f) => `### ${f.q}\n${f.a}`).join("\n\n");
  return `# Spool

> Spool is a free, open-source screen recorder for Mac that makes recordings look edited (automatic zooms on clicks, backgrounds, a movable camera bubble, cutting by deleting words from the transcript) and shares them as links from a share site you host yourself, which shows who watched and where they stopped.

Spool has two parts: a Mac app (macOS 15 or later) and a share site (Next.js) that you deploy to your own hosting, such as Vercel with Neon Postgres and Cloudflare R2. The share site can also record in the browser, make transcripts with an AssemblyAI or OpenAI key, suggest tags with your own AI key, and connect to AI assistants over MCP.

## Key facts

- Price: the app is free (MIT licence). No watermark, no per-person seats. You pay only for your own hosting.
- Platform: macOS 15 or later for the app. Viewers need only a web browser.
- Sharing: links come from your own domain, with your logo and colours if you like.
- Viewer data: views, who watched (with an email gate), how far each person got, drop-off, comments at a moment, call-to-action clicks.
- Download: ${origin}/download
- Source and docs: ${repoUrl}${TIP_URL ? `\n- Support: optional pay-what-you-want at ${origin}/tip. Nothing is locked behind it.` : ""}

## Compared with other tools (prices checked ${CHECKED})

${COMPARE.map((r) => `- ${r.name}: ${COMPARE_COLS.map((c, i) => `${c.toLowerCase()} ${r.cells[i] === true ? "yes" : r.cells[i] === false ? "no" : r.cells[i]}`).join("; ")}`).join("\n")}

Comparison pages:
${COMPARISONS.map((c) => `- [${c.title}](${origin}/vs/${c.slug})`).join("\n")}

## Docs

- [Host Spool yourself](${repoUrl}/blob/main/docs/self-hosting.md): the share site, database, storage, email and connecting the Mac app.
- [Connect AI assistants (MCP)](${repoUrl}/blob/main/docs/mcp.md)
- [README](${repoUrl}#readme), including known limits.

## Questions people ask

${faq}
`;
}
