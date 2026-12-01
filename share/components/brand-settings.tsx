"use client";

import { useState, type ChangeEvent } from "react";
import { sendJson } from "@/lib/client";

export interface BrandValue {
  name: string;
  accent: string;
  background: string;
  text: string;
  logo: string;
  homeUrl: string;
  font: string;
  redirectRoot: boolean;
  /** When the owner confirmed they may use this brand, or "". */
  rightsConfirmedAt?: string;
}

interface SiteBrand {
  name: string;
  homeUrl: string;
  accent: string;
  background: string;
  text: string;
  font: string;
  logo: string;
  logoSource: string;
  found: string[];
}

type ColourKey = "accent" | "background" | "text";
const COLOURS: [ColourKey, string, string][] = [
  ["accent", "Accent", "#ff6a3d"],
  ["background", "Background", "#0e0f11"],
  ["text", "Text", "#ecedee"],
];

const LOGO_MAX_BYTES = 100 * 1024;
type TextKey = Exclude<keyof BrandValue, "redirectRoot">;
const KEYS: TextKey[] = [
  "name",
  "accent",
  "background",
  "text",
  "logo",
  "homeUrl",
  "font",
];

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

const same = (a: BrandValue, b: BrandValue) =>
  KEYS.every((k) => a[k] === b[k]) && a.redirectRoot === b.redirectRoot;

/** White-label settings: the logo, name, colours and font viewers see on share pages. */
export function BrandSettingsForm({
  value,
  fonts,
}: {
  value: BrandValue;
  fonts: readonly string[];
}) {
  const [saved, setSaved] = useState<BrandValue>(value);
  const [b, setB] = useState<BrandValue>(value);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [paste, setPaste] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const set = (patch: Partial<BrandValue>) => {
    setMessage(null);
    setB((cur) => ({ ...cur, ...patch }));
  };

  async function onLogo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(svg\+xml|png|jpeg|webp)$/.test(file.type)) {
      return setMessage({ ok: false, text: "Use an SVG, PNG, JPEG or WebP." });
    }
    if (file.size > LOGO_MAX_BYTES)
      return setMessage({ ok: false, text: "Logo must be under 100 KB." });
    set({ logo: await readAsDataUrl(file) });
  }

  function applyPaste() {
    try {
      const raw = JSON.parse(paste) as Record<string, unknown>;
      const patch: Partial<Record<TextKey, string>> & {
        redirectRoot?: boolean;
      } = {};
      for (const k of KEYS)
        if (typeof raw[k] === "string") patch[k] = raw[k] as string;
      if (typeof raw.redirectRoot === "boolean")
        patch.redirectRoot = raw.redirectRoot;
      if (Object.keys(patch).length === 0) throw new Error("none");
      set(patch);
      setPaste("");
      setImporting(false);
      setMessage({
        ok: true,
        text: "Filled in. Check the preview, then save.",
      });
    } catch {
      setMessage({
        ok: false,
        text: "That isn't brand JSON. Expect fields like name, accent, background, text.",
      });
    }
  }

  const [rights, setRights] = useState(!!value.rightsConfirmedAt);
  const [reading, setReading] = useState(false);

  async function fromSite() {
    const url = b.homeUrl.trim();
    if (!url) return setMessage({ ok: false, text: "Type the brand's website first." });
    setReading(true);
    setMessage({ ok: true, text: "Reading the website…" });
    const res = await sendJson<SiteBrand>("POST", "/api/owner/brand/from-site", { url });
    setReading(false);
    if (!res.ok) return setMessage({ ok: false, text: res.message });
    const d = res.data;
    const patch: Partial<BrandValue> = { homeUrl: d.homeUrl };
    for (const k of ["name", "accent", "background", "text", "font", "logo"] as const) if (d[k]) patch[k] = d[k];
    set(patch);
    const labels: Record<string, string> = { name: "name", accent: "accent colour", background: "background", text: "text colour", font: "font", logo: "logo" };
    setMessage({
      ok: true,
      text: d.found.length
        ? `Filled in ${d.found.map((f) => labels[f]).join(", ")}. Check the preview.${d.logo ? ` The logo is the site's ${d.logoSource}: upload the official one if it looks small.` : ""}`
        : "Couldn't find much on that page. Fill the brand in by hand.",
    });
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const { rightsConfirmedAt: _seen, ...fields } = b;
    void _seen;
    const res = await sendJson<BrandValue>("POST", "/api/owner/brand", {
      ...fields,
      ...(rights && !saved.rightsConfirmedAt ? { confirmRights: true } : {}),
    });
    setBusy(false);
    if (res.ok) {
      setB(res.data);
      setSaved(res.data);
    }
    setMessage(
      res.ok
        ? { ok: true, text: "Saved. Share pages use it now." }
        : { ok: false, text: res.message },
    );
  }

  const dirty = !same(b, saved);
  const brandedNow = !!(b.name || b.logo || b.accent || b.background || b.text || b.font);
  const accent = b.accent || "#ff6a3d";
  const ground = b.background || "#0e0f11";
  const ink = b.text || "#ecedee";

  return (
    <div className="panel brand-form">
      <div className="brand-grid">
        <div className="fields">
          <label className="field-row">
            <span>Name</span>
            <input
              className="input"
              placeholder="e.g. Spotify"
              value={b.name}
              maxLength={60}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>

          <label className="field-row">
            <span>Website</span>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <input
                className="input"
                type="url"
                placeholder="https://example.com"
                value={b.homeUrl}
                onChange={(e) => set({ homeUrl: e.target.value.trim() })}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={reading || !b.homeUrl.trim()}
                onClick={(e) => {
                  e.preventDefault();
                  void fromSite();
                }}
                title="Read the name, colours, font and logo from this website"
              >
                {reading ? "Reading…" : "Fill in from site"}
              </button>
            </div>
          </label>

          <div className="field-row">
            <span>Colours</span>
            <div className="brand-colours">
              {COLOURS.map(([k, label, fallback]) => (
                <label
                  key={k}
                  className="brand-colour"
                  title={b[k] ? `${label} ${b[k]}` : `${label}: Spool default`}
                >
                  <input
                    type="color"
                    aria-label={label}
                    value={b[k] || fallback}
                    onChange={(e) =>
                      set({ [k]: e.target.value } as Partial<BrandValue>)
                    }
                  />
                  <span className="small">{label}</span>
                  {b[k] && (
                    <button
                      type="button"
                      className="link-btn small"
                      aria-label={`Reset ${label}`}
                      onClick={(e) => {
                        e.preventDefault();
                        set({ [k]: "" } as Partial<BrandValue>);
                      }}
                    >
                      ×
                    </button>
                  )}
                </label>
              ))}
            </div>
          </div>

          <label className="field-row">
            <span>Font</span>
            <select
              className="input"
              value={b.font}
              onChange={(e) => set({ font: e.target.value })}
            >
              <option value="">Spool default</option>
              {fonts.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>

          <div className="field-row">
            <span>Logo</span>
            <div className="row">
              <label className="btn btn-sm">
                {b.logo ? "Change" : "Upload"}
                <input
                  type="file"
                  accept="image/svg+xml,image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => void onLogo(e)}
                />
              </label>
              {b.logo ? (
                <button
                  type="button"
                  className="link-btn small"
                  onClick={() => set({ logo: "" })}
                >
                  Remove
                </button>
              ) : (
                <span className="small muted">SVG or PNG, under 100 KB</span>
              )}
            </div>
          </div>
        </div>

        <div
          className="brand-preview-card"
          aria-label="Preview"
          style={{ background: ground, color: ink }}
        >
          <div
            className="bp-bar"
            style={{
              borderColor: `color-mix(in srgb, ${ink} 14%, transparent)`,
            }}
          >
            {b.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URI preview
              <img src={b.logo} alt="" className="bp-logo" />
            ) : (
              <b>{b.name || "Spool"}</b>
            )}
          </div>
          <div
            className="bp-video"
            style={{ background: `color-mix(in srgb, ${ink} 10%, ${ground})` }}
          >
            <span className="bp-progress" style={{ background: accent }} />
          </div>
          <p
            className="bp-title"
            style={{
              fontFamily: b.font ? `"${b.font}", var(--font-ui)` : undefined,
            }}
          >
            Quarterly walkthrough
          </p>
          <span className="bp-button" style={{ background: accent }}>
            Book a call
          </span>
          <span className="bp-label">Preview</span>
        </div>
      </div>

      <label className="check small brand-rights">
        <input
          type="checkbox"
          checked={rights}
          disabled={!!saved.rightsConfirmedAt}
          onChange={(e) => {
            setMessage(null);
            setRights(e.target.checked);
          }}
        />
        I own this brand or have permission to use it on my share pages
      </label>

      <label className="check small brand-redirect">
        <input
          type="checkbox"
          checked={b.redirectRoot}
          disabled={!b.homeUrl}
          onChange={(e) => set({ redirectRoot: e.target.checked })}
        />
        Send visitors of this site&apos;s front page to your website
      </label>

      {importing && (
        <div className="brand-paste">
          <p className="small muted">
            Ask Claude to turn your Claude Design system into Spool brand
            settings (the prompt is in the Branding guide), then paste the JSON
            here.
          </p>
          <textarea
            className="input"
            rows={4}
            aria-label="Brand JSON"
            placeholder='{"name": "Spotify", "accent": "#1DB954", "background": "#121212", "text": "#FFFFFF"}'
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={!paste.trim()}
              onClick={applyPaste}
            >
              Fill in
            </button>
            <button
              type="button"
              className="link-btn small"
              onClick={() => setImporting(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="form-foot">
        {!importing && (
          <button
            type="button"
            className="link-btn small"
            onClick={() => setImporting(true)}
          >
            Import from Claude
          </button>
        )}
        <span className="grow" />
        {message && (
          <p
            className={message.ok ? "ok-text small" : "alert small"}
            role="status"
          >
            {message.text}
          </p>
        )}
        {dirty && (
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => setB(saved)}
            disabled={busy}
          >
            Undo
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy || !dirty || (brandedNow && !rights)}
          onClick={() => void save()}
        >
          Save
        </button>
      </div>
    </div>
  );
}
