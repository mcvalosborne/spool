# Tag moments in your videos

Tags mark the moments that matter across your recordings: every time pricing comes up, each objection, each feature request. Then you can see where each theme appears.

## Suggested tags

You don't have to invent tags up front. Dashboard → **Tags** → **Suggested tags** lists themes found in your transcripts, with the videos they came up in:

- Spool on your Mac proposes up to three topics per recording with Apple's on-device model.
- Tagging with your own AI key proposes new tags as it goes.
- **Find themes across videos** asks your AI to read your latest 15 transcripts and suggest tags for recurring themes.

**Add tag** keeps one (and, with an AI key saved, tags those videos straight away); **Dismiss** hides it for good.

## Set up tags

Dashboard → **Tags**. Add a tag with a short name and a line on what counts ("any mention of cost or plans"). That description keeps tagging consistent, whether you do it or Claude does.

## Tag a moment

On a video's page, hover a transcript line and press **+**. Shift-click another line to select a range, pick a tag and press **Tag**. The words spoken become the moment's quote.

Tagged moments show:

- as coloured marks on a strip under the video (click one to jump there);
- as a coloured edge on those transcript lines;
- in the **Tagged moments** list, where you can remove them.

## Let Claude tag for you

With the [MCP connector](mcp.md), ask Claude something like:

> Read my last five videos and tag pricing, objections and feature requests. Create the tags if they don't exist.

Claude reads the transcripts and adds moments as **suggested**. They show striped on the strip and marked "to review". Press **Accept** or **Reject** on the video page. Suggested moments don't count in the grid or on public pages until accepted.

Then ask: "Show me every objection about price, with links."

## Tag automatically with your own AI key

Dashboard → Settings → **AI tagging**:

1. Pick a provider: Anthropic (Claude), OpenAI, xAI (Grok) or Google (Gemini).
2. Pick a Claude model, or type the model name your provider gives you.
3. Paste an API key from that provider and press **Save**, then **Test**.

On a video's page, **Suggest with AI** sends that video's transcript, chapter titles and your tag names (with their descriptions) to the provider. What comes back arrives as suggestions to accept or reject. Tick **Tag new videos automatically** to run it once on each new video when its transcript arrives.

- It runs on your key and bills your account with that provider.
- The key is encrypted with a key derived from `SESSION_SECRET` and never shown again. If you change `SESSION_SECRET`, enter the key again.
- Unknown tags, impossible times and repeats of moments already there are dropped.
- Good tag descriptions make the biggest difference to what it finds.

## What AI tagging costs

Every request made with your key is recorded with its real token counts. Settings → AI tagging shows this month's runs, tokens and cost, and, once you've tagged at least 10 minutes of video, the measured cost per hour of video on the model you've chosen.

Before that, it shows an estimate. An hour of speech is about 20,000 tokens in (the transcript with line times) and 5,000 out (the moments and the model's reasoning):

| Model | About per hour of video |
| --- | --- |
| Claude Opus 5.5 | $0.18 |
| Claude Sonnet 5.5 | $0.09 |
| Claude Haiku 5.5 | under $0.01 |
| On your Mac | free |

**Find themes** costs about the same as tagging 15 minutes of video.

**Monthly limit.** Tagging stops for the month once Spool's records reach your limit: $5 by default for Claude, or 2 million tokens for other providers (Spool doesn't know their prices). Change or clear it in Settings → AI tagging. Set a spend limit with your provider as well: it also covers the key being used outside Spool.

## Suggest tags on your Mac, for free

If your Mac has Apple Intelligence (macOS 26 or later), Spool can suggest tags itself after you share a recording. Apple's on-device model reads the transcript and picks moments for the tags on your share site. Only the suggestions are sent to your site; the transcript never goes to an AI company.

It's on by default: Spool → Settings → **Tags** → **Suggest tags on this Mac after sharing**. Suggestions wait on the video's page for you to accept, like any AI suggestion. It runs once per video, and it skips videos the site is already tagging with your own AI key.

The on-device model is smaller than Claude or GPT, so it suggests fewer and simpler moments. Clear tag descriptions help it most.

## See where themes come up

Dashboard → **Tags** shows a grid of videos against tags, with the number of accepted moments in each cell. Click a tag to list all its moments, each linked to the exact second.

## Public tags

Tags are private by default and never leave the dashboard and API.

Tick **Public** on a tag only if it's a topic you're happy for anyone to see. On a **public** video, public tags with accepted moments show under the player as topic links, and go into the page's search data (`keywords`) and the embed code.

Keep these private:

- internal labels: objections, sentiment, deal stage, "weak demo";
- anything about people: names, roles, opinions of them;
- competitor and client names;
- anything an AI suggested that you haven't checked.
