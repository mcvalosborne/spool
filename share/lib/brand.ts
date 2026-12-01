import { z } from "zod";
import { query } from "./db";

/**
 * White-label settings for the pages viewers see (the share page, its gate and the root page).
 * Everything is optional: an empty brand leaves the site looking like stock Spool.
 */

const hex = z.union([
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour like #1A2B3C."),
  z.literal(""),
]);

/** Small images only, inlined as data URIs so the strict CSP (img-src 'self' data:) still holds. */
export const LOGO_MAX_CHARS = 150_000;
const logo = z.union([
  z
    .string()
    .max(
      LOGO_MAX_CHARS,
      "Logo is too big. Use an SVG or a PNG under about 100 KB.",
    )
    .regex(
      /^data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/,
      "Logo must be a base64 data URI (SVG, PNG, JPEG or WebP).",
    ),
  z.literal(""),
]);

const httpsUrl = z.union([
  z
    .url()
    .max(500)
    .refine((u) => u.startsWith("https://"), "Use an https:// address."),
  z.literal(""),
]);

/** Fonts on offer (loaded in brand-fonts.ts). "" keeps Spool's Inter and Space Grotesk. */
export const BRAND_FONTS = [
  "DM Sans",
  "IBM Plex Sans",
  "Lato",
  "Manrope",
  "Montserrat",
  "Nunito Sans",
  "Open Sans",
  "Outfit",
  "Plus Jakarta Sans",
  "Poppins",
  "Roboto",
  "Source Sans 3",
  "Work Sans",
] as const;
export type BrandFont = (typeof BRAND_FONTS)[number];

const fields = {
  /** Shown beside the logo and in the browser tab, e.g. "Acme". */
  name: z.string().trim().max(60),
  /** Buttons, links and the progress bar. */
  accent: hex,
  /** Page background. Panels and borders are mixed from this and `text`. */
  background: hex,
  /** Main text colour. */
  text: hex,
  /** Logo shown in the share bar and used as the tab icon. */
  logo,
  /** Where the logo links. */
  homeUrl: httpsUrl,
  /** Font for headings and text. */
  font: z.union([z.enum(BRAND_FONTS), z.literal("")]),
  /** Send visitors to the root page on to homeUrl instead of showing the branded home page. */
  redirectRoot: z.boolean(),
};

export const brandSchema = z.strictObject({
  name: fields.name.default(""),
  accent: fields.accent.default(""),
  background: fields.background.default(""),
  text: fields.text.default(""),
  logo: fields.logo.default(""),
  homeUrl: fields.homeUrl.default(""),
  font: fields.font.default(""),
  redirectRoot: fields.redirectRoot.default(false),
  /** When the owner confirmed they own the brand or may use it (ISO time), or "". */
  rightsConfirmedAt: z.string().max(40).default(""),
});
export type Brand = z.infer<typeof brandSchema>;

export const BRAND_DEFAULT: Brand = brandSchema.parse({});

/** PATCH-style input: any subset of fields, with no defaults filled in, so missing fields stay as stored. */
export const brandPatchSchema = z.strictObject({
  name: fields.name.optional(),
  accent: fields.accent.optional(),
  background: fields.background.optional(),
  text: fields.text.optional(),
  logo: fields.logo.optional(),
  homeUrl: fields.homeUrl.optional(),
  font: fields.font.optional(),
  redirectRoot: fields.redirectRoot.optional(),
  /** Required (once) before a name, logo, colours or font are saved. */
  confirmRights: z.literal(true).optional(),
});
export type BrandPatch = z.infer<typeof brandPatchSchema>;

/** A brand can't be saved until the owner confirms they own it or may use it. */
export class BrandRightsError extends Error {
  constructor() {
    super("Confirm that you own this brand or have permission to use it.");
  }
}

export async function getBrand(): Promise<Brand> {
  const rows = await query<{ value: unknown }>(
    `select value from settings where key = 'brand'`,
  );
  const raw = rows[0]?.value;
  const parsed = brandSchema.safeParse(
    typeof raw === "string" ? JSON.parse(raw) : (raw ?? {}),
  );
  return parsed.success ? parsed.data : BRAND_DEFAULT;
}

export async function saveBrand(value: Brand): Promise<void> {
  await query(
    `insert into settings (key, value) values ('brand', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(value)],
  );
}

/** Merge a partial update into the stored brand and save it. */
export async function updateBrand(patch: BrandPatch): Promise<Brand> {
  const { confirmRights, ...fields } = patch;
  const next = brandSchema.parse({ ...(await getBrand()), ...fields });
  if (confirmRights) next.rightsConfirmedAt = new Date().toISOString();
  if (isBranded(next) && !next.rightsConfirmedAt) throw new BrandRightsError();
  await saveBrand(next);
  return next;
}

/** Whether any of the look has been changed from stock Spool. */
export function isBranded(b: Brand): boolean {
  return !!(b.name || b.logo || b.accent || b.background || b.text || b.font);
}

/** Relative luminance (WCAG) of a #rrggbb colour. */
export function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * CSS custom properties that restyle the page. Colours were validated as hex by the schema,
 * so they are safe to put in a style tag. Returns "" when nothing is set.
 */
export function brandCss(b: Brand, fontFamily = ""): string {
  const vars: string[] = [];
  // fontFamily comes from next/font (brand-fonts.ts), never from stored input.
  if (fontFamily) vars.push(`--font-ui:${fontFamily}`, `--font-head:${fontFamily}`);
  if (b.accent) {
    vars.push(
      `--accent:${b.accent}`,
      `--on-accent:${luminance(b.accent) > 0.4 ? "#111111" : "#ffffff"}`,
    );
  }
  if (b.background) vars.push(`--ground:${b.background}`);
  if (b.text) vars.push(`--text:${b.text}`);
  if (b.background || b.text) {
    vars.push(
      "--panel:color-mix(in oklab,var(--ground),var(--text) 5%)",
      "--panel-2:color-mix(in oklab,var(--ground),var(--text) 9%)",
      "--hairline:color-mix(in oklab,var(--ground),var(--text) 14%)",
      "--hairline-strong:color-mix(in oklab,var(--ground),var(--text) 22%)",
      "--muted:color-mix(in oklab,var(--text) 68%,var(--ground))",
    );
  }
  if (b.background && luminance(b.background) > 0.5)
    vars.push("color-scheme:light");
  return vars.length ? `:root{${vars.join(";")}}` : "";
}
