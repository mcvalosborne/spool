# Put your brand on share links

A self-hosted share site can carry your logo, name and colours, on your own domain. Viewers see your brand, not Spool's.

## What changes

When a brand is set, share pages (and the password or email gate in front of them) show:

- your logo and name at the top left, linked to your home page;
- your accent colour on buttons, links and the progress bar;
- your background and text colours, with panels and borders mixed from those two. A light background switches the page to light mode;
- your font, from a list of 13 common web fonts (Plus Jakarta Sans, DM Sans, Manrope, Poppins and more);
- your name in the browser tab (`Q4 walkthrough · Acme`), and your logo as the tab icon.

The root of the site (`https://videos.example.com/`) becomes a branded front page: your logo, "Videos from Acme", and a button to your home page. It replaces the Spool landing page. Tick **Send visitors to the site's front page straight to my home page** to skip it and redirect instead (you still see the front page when signed in).

Leave any field empty to keep Spool's default for it.

## Set it from the dashboard

Dashboard → Settings → **Brand**:

1. Type the brand's website and press **Fill in from site**: Spool reads the name, accent colour, background and text colours, font and logo from the homepage. Check what it found; replace the logo with the official file if it looks small. Or type everything yourself.
2. Pick the three colours and a font.
3. Upload a logo: SVG, PNG, JPEG or WebP, under 100 KB. A wide logo with the name in it works best. It shows 26 px tall.
4. Tick **I own this brand or have permission to use it** (needed once), then press **Save**.

## Set it from Claude Design

If your brand lives in a Claude Design design system, Claude can turn it into Spool's brand settings. Paste this prompt into Claude, with your design system attached or linked:

```text
Read my design system and give me brand settings for Spool, my video share site.
Return only JSON with these fields, all strings:

- name: the brand name as it should appear next to the logo.
- accent: the main brand or action colour, as #RRGGBB.
- background: the page background colour for a viewer page, as #RRGGBB.
- text: the main body text colour on that background, as #RRGGBB.
- homeUrl: the brand's website, starting with https://.
- font: the closest match from this list, or "": DM Sans, IBM Plex Sans, Lato,
  Manrope, Montserrat, Nunito Sans, Open Sans, Outfit, Plus Jakarta Sans,
  Poppins, Roboto, Source Sans 3, Work Sans.
- logo: the logo as a base64 data URI (data:image/svg+xml;base64,...). Use the
  horizontal logo with the wordmark if there is one. Keep it under 100 KB.
  Leave it as "" if you can't produce the file.

Check that text on background passes WCAG AA contrast (4.5:1). If the design
system has light and dark themes, use the light one.
```

Then either:

- paste the JSON into Dashboard → Settings → **Brand** → **Import from Claude**, check it, and press **Save**; or
- send it straight to the site, using your `SPOOL_API_TOKEN`:

```bash
curl -X PATCH https://videos.example.com/api/v1/brand \
  -H "Authorization: Bearer $SPOOL_API_TOKEN" \
  -H "Content-Type: application/json" \
  --data @brand.json
```

## The brand API

Same bearer token as the rest of `/api/v1`.

| Call                  | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `GET /api/v1/brand`   | Returns the current brand.                                            |
| `PATCH /api/v1/brand` | Changes the fields you send and leaves the rest. `""` clears a field. |

Saving a brand the first time needs `"confirmRights": true` in the same request, which records that you own the brand or may use it.

Fields: `name` (up to 60 characters), `accent`, `background`, `text` (each `#RRGGBB`), `logo` (base64 data URI: SVG, PNG, JPEG or WebP, up to about 100 KB), `homeUrl` (`https://` only), `font` (one of the 13 names above, or `""`) and `redirectRoot` (`true` sends front-page visitors to `homeUrl`). Anything else is refused with a 400.

Logos are stored in the database and shown as data URIs. The site's content security policy stays strict, and an SVG logo can't run scripts because it is only ever shown as an image.

## Use your own domain

Add a subdomain such as `videos.example.com` to the share site's hosting (on Vercel: Project → Settings → Domains), point a CNAME at it, and set `PUBLIC_BASE_URL=https://videos.example.com`. Share links then look like `https://videos.example.com/v/abc123`. See [Host Spool yourself](self-hosting.md) for the full setup.

Serving the site under a path on another site (`example.com/videos/...`) isn't supported yet. Use a subdomain.
