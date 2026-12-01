import { brandCss, type Brand } from "@/lib/brand";
import { brandFontFamily } from "@/lib/brand-fonts";

/** The brand's colours and font as CSS variables. Renders nothing for an unbranded site. */
export function BrandStyle({ b }: { b: Brand }) {
  const css = brandCss(b, brandFontFamily(b.font));
  return css ? <style>{css}</style> : null;
}

/** The brand's logo (or name), linked to its home page when one is set. */
export function BrandMark({ b, className = "" }: { b: Brand; className?: string }) {
  if (!b.logo && !b.name) return null;
  const mark = b.logo ? (
    // eslint-disable-next-line @next/next/no-img-element -- a data URI; next/image adds nothing here
    <img src={b.logo} alt={b.name || "Logo"} className="brand-logo" />
  ) : (
    <strong>{b.name}</strong>
  );
  return b.homeUrl ? (
    <a href={b.homeUrl} className={`brand-mark ${className}`.trim()} rel="noopener">
      {mark}
    </a>
  ) : (
    <span className={`brand-mark ${className}`.trim()}>{mark}</span>
  );
}
