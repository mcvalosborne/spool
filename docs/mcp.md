# Use Spool from Claude (MCP connector)

Your share site has a built-in [MCP](https://modelcontextprotocol.io) server. Connect it to Claude, or any app that speaks MCP, and ask in plain words:

- "Which of my videos did people watch this week, and who left comments?"
- "Make the Q4 walkthrough public, with a one-line description, and give me the embed code for our blog."
- "Read the transcript of the onboarding video and draft a follow-up email."
- "Which video covers pricing for small teams? Send me the link to that moment."
- "Set my share pages to our brand from this design system."

The server lives at `https://<your-site>/api/mcp`, for example `https://spool.cam/api/mcp`.

## Connect it

**Claude (web and desktop):** Settings → Connectors → **Add custom connector**. Name it Spool and paste your `/api/mcp` address. Claude opens your site; sign in as the owner and press **Allow**.

**Claude Code:**

```bash
claude mcp add --transport http spool https://spool.cam/api/mcp
```

Then run `/mcp` in Claude Code and choose Spool to sign in.

**Scripts and other tools** can skip the sign-in and send your API token instead:

```bash
claude mcp add --transport http spool https://spool.cam/api/mcp \
  --header "Authorization: Bearer $SPOOL_API_TOKEN"
```

Each app you allow shows under Dashboard → Settings → **Connected**. **Disconnect** stops it at once.

## What it can do

| Tool               | What it does                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_videos`      | Your videos with share links and headline stats. Filters by title words or folder.                                                          |
| `search_transcripts` | Find where a topic comes up across all your videos: passages with a timestamp and a link that opens the video at that moment. |
| `get_video`        | One video: link settings, stats, where viewers stopped, chapters, comments, recent viewers, and optionally the transcript.                 |
| `update_video`     | Change a share link: title, folder, public, description, password, email gate, expiry, comments, downloads, button, or turn the link off. |
| `get_embed_code`   | HTML to put the video on your own site, with its transcript and search data.                                                                 |
| `get_brand`        | Your logo, name, colours and font.                                                                                                            |
| `set_brand`        | Change them. Claude can read your Claude Design system and fill these in.                                                                     |
| `list_tags`, `save_tag` | Read and change your tags. See [Tag moments](tags.md). |
| `tag_moments`      | Mark moments in a video. They arrive as suggestions for you to accept. |
| `get_moments`, `update_moment` | Find tagged moments with links; accept, move or remove them. |
| `activity_summary` | Views and comments across all videos for the last N days.                                                                                    |

Nothing deletes a video. Removing a tagged moment only removes the mark. Turning a link off is reversible.

## How sign-in works

The server uses OAuth 2.1 with PKCE, the method MCP apps expect:

- the app finds your site's sign-in endpoints at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`;
- it registers itself at `/api/oauth/register`; nothing is stored until you approve;
- you approve it on `/oauth/authorize` while signed in as the owner;
- it receives a token that works like a connected Mac's, until you disconnect it.

Redirect addresses must be `https://`, or `http://` on `localhost`.

## Updating an existing site

This adds two columns to the `connect_codes` table. After deploying, run the schema once:

```bash
cd share && DATABASE_URL='postgres://…' npm run db:apply
```
