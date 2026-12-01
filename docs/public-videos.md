# Public videos, transcripts and embeds

Share links are private by default: search engines and AI crawlers are told to skip them. Switch a video to **Public** when you want it found, and embed it on your own site to bring that traffic home.

## What Public does

On the video's dashboard page → **Public and embed** → tick **Public**. The share page then:

- tells search engines and AI crawlers they may index it;
- shows the full transcript as text under the player, grouped by chapter, with timestamps that jump the video;
- carries `VideoObject` structured data (title, description, thumbnail, length, transcript, and chapters as key moments), so search engines can show it as a video result;
- appears in your `/sitemap.xml` with video details.

Public only takes effect while the link is on, not expired, and has **no password or email gate**. A gated video stays out of search even with Public ticked.

The transcript comes from the Mac app. If you chose to keep captions to the dashboard only, the page has no transcript and only the title and description are indexed.

Add a **description** for search results. Left empty, the start of the transcript is used.

## Embed on your own site

**Copy embed code** gives you HTML to paste into any page (a blog post, a docs page, a landing page):

- the player, in a responsive frame;
- the transcript in a collapsible **Transcript** block;
- the same structured data as the share page.

Because the transcript and structured data sit in your page, search engines credit your site (say `example.com/blog/…`), not the share site. **Player only** copies just the frame.

Embedding works for any open, ungated link, public or not. Views from embeds count in your dashboard like any other view. Comments and downloads are hidden in the embedded player.

To limit which sites may embed your videos, set `EMBED_ORIGINS` on the share site to a space-separated list, e.g. `https://example.com https://www.example.com`. Unset, any site can embed. Every page other than the embed player refuses to be framed.

## From the API

Same bearer token as the rest of `/api/v1`:

```bash
# make a video public, with a description
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"public":true,"description":"How we roll Claude out to revenue teams."}' \
  $SPOOL/api/v1/videos/$ID

# get the embed code: {embedUrl, public, iframe, full}
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/videos/$ID/embed
```

The video object includes `public`, `publicActive` (actually indexable right now), `description` and `embedUrl` (null while the link is closed or gated). `GET …/embed` answers `409` for a closed or gated link.

## Updating an existing site

This adds two database columns. After deploying, run the schema once:

```bash
cd share && DATABASE_URL='postgres://…' npm run db:apply
```
