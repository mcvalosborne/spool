# Deploying Spool share

Target: Vercel for the app, Supabase Postgres for data, and a private S3 bucket for video files (Supabase Storage or Cloudflare R2).

spool.cam runs this way on Cloudflare R2 and Neon Postgres. Supabase works the same way for both. Do the checks in step 8 on your own setup before you rely on it.

## Why uploads go straight to storage

Vercel Functions reject request bodies over 4.5 MB. A recording is far bigger, so the file can never pass through the app. With `STORAGE_DRIVER=s3` the app only hands out a presigned URL: the Mac app `PUT`s the file directly to the bucket, and the browser plays it from a short-lived presigned `GET`. The local driver is for your own machine or a VPS with a disk; it does not work on Vercel.

## 1. Database (Supabase Postgres)

1. Create a Supabase project. Pick a region near you.
2. Open **SQL Editor**, paste the contents of `supabase/schema.sql`, and run it. It is safe to run again later.
3. Open **Connect** and copy the **Transaction pooler** connection string (port 6543). Put your database password in it. This is `DATABASE_URL`.

The schema turns on row level security for every table and adds no policies. The app connects as the table owner, which bypasses RLS. Supabase's public REST API sees nothing.

Neon, or any Postgres 15+, works the same way: use its pooled connection string as `DATABASE_URL` and apply the schema with the command below.

You can also apply the schema from your machine:

```bash
DATABASE_URL='postgres://…' npm run db:apply
```

## 2. Storage

Pick one. The bucket must be **private** in both cases.

### Option A: Supabase Storage

1. **Storage → New bucket**. Name it `spool`. Leave "Public bucket" off. Raise the bucket's file size limit to fit your recordings (the project-wide upload limit under Storage settings applies too).
2. **Storage → Settings → S3 Connection**: turn it on and create an access key.
3. Values:

| Variable                                   | Value                                             |
| ------------------------------------------ | ------------------------------------------------- |
| `S3_ENDPOINT`                              | `https://<project-ref>.supabase.co/storage/v1/s3` |
| `S3_REGION`                                | your project's region, e.g. `eu-west-2`           |
| `S3_BUCKET`                                | `spool`                                           |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the key you created                               |
| `S3_FORCE_PATH_STYLE`                      | `true`                                            |

Supabase Storage has no per-bucket CORS setting; it is expected to answer browser requests from any origin. Confirm with the playback check in step 8.

### Option B: Cloudflare R2

1. **R2 → Create bucket**. Name it `spool`. Do not enable public access.
2. **R2 → Manage API tokens → Create token** with Object Read & Write on that bucket.
3. Values:

| Variable                                   | Value                                           |
| ------------------------------------------ | ----------------------------------------------- |
| `S3_ENDPOINT`                              | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_REGION`                                | `auto`                                          |
| `S3_BUCKET`                                | `spool`                                         |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | from the token                                  |
| `S3_FORCE_PATH_STYLE`                      | `true`                                          |

4. Add the CORS rule: bucket → **Settings → CORS policy**.

```json
[
  {
    "AllowedOrigins": ["https://share.example.com"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["Content-Type", "Range"],
    "ExposeHeaders": [
      "Content-Length",
      "Content-Range",
      "Accept-Ranges",
      "ETag"
    ],
    "MaxAgeSeconds": 3600
  }
]
```

Replace the origin with your own. `GET`/`HEAD` with `Range` covers browser playback and seeking. `PUT` with `Content-Type` covers a direct upload from a browser. The Mac app is not a browser and uploads fine without the rule, but keep `PUT` in so a web uploader works later.

## 3. Secrets

Generate three values of at least 16 characters each:

```bash
node -e "const c=require('crypto');for(const n of ['SPOOL_API_TOKEN','OWNER_PASSWORD','SESSION_SECRET'])console.log(n+'='+c.randomBytes(32).toString('base64url'))"
```

Store them in a password manager. The app will not start in production without them. If you will only sign in with Google (step 6), you can skip `OWNER_PASSWORD`.

## 4. Vercel

1. Put this folder in a Git repository and import it in Vercel, or run `vercel` from the folder. Framework preset: Next.js. No build settings to change.
2. Add the environment variables for **Production** (and Preview if you use it) **before the first build**:

| Variable                                              | Value                                           |
| ----------------------------------------------------- | ----------------------------------------------- |
| `SPOOL_API_TOKEN`, `OWNER_PASSWORD`, `SESSION_SECRET` | from step 3                                     |
| `OWNER_NAME`                                          | your name, as viewers should see it             |
| `PUBLIC_BASE_URL`                                     | `https://share.example.com` (no trailing slash) |
| `DATABASE_URL`                                        | pooler URI from step 1                          |
| `STORAGE_DRIVER`                                      | `s3`                                            |
| `S3_*`                                                | from step 2                                     |

3. Change `regions` in `vercel.json` to the [Vercel region](https://vercel.com/docs/edge-network/regions) nearest your database. It is set to London (`lhr1`).
4. Deploy.
5. Add your domain under **Settings → Domains** and point DNS at Vercel.

`S3_ENDPOINT` and `S3_BUCKET` are baked into the Content-Security-Policy at build time. If you change either one, redeploy.

Location data on the dashboard comes from Vercel's `x-vercel-ip-country` and `x-vercel-ip-city` headers. Nothing to configure.

## 5. Email (optional)

Email does two things:

- **Email codes.** Without email, a link with "Ask viewers for their email" accepts any typed address. With it, the viewer must enter a 6-digit code sent to that address.
- **Email me.** The dashboard can email you when someone comments, finishes a video or watches half, straight away or as a daily or weekly summary. See [Email me](README.md#email-me).

1. Create a Resend account and add a sending domain under **Domains**. Add the DNS records it shows and wait until the domain is verified. Resend will not deliver to other people from an unverified domain.
2. Create an API key with sending access.
3. In Vercel add `RESEND_API_KEY` and `EMAIL_FROM` (for example `Spool <codes@yourdomain.com>`, on the verified domain), then redeploy.

The app refuses to start in production if `RESEND_API_KEY` is set and `EMAIL_FROM` is missing. Set `EMAIL_VERIFY=off` to turn codes off without removing the key.

For **Email me**, also add `CRON_SECRET` (16+ characters, generate it like the secrets in step 3) and redeploy. `vercel.json` already runs the summary check every hour, and Vercel sends the secret with each call. **On the free Hobby plan** Vercel only allows a daily cron and refuses to deploy an hourly one: change the schedule in `share/vercel.json` to `0 9 * * *` (09:00 UTC), or remove the `crons` entry and call the URL hourly from another scheduler. With a daily run, summaries go out at that time on the day they're due. Then on `/dashboard`, choose how often and what to hear about, enter your address, press **Save**, then **Send a test email**.

The Resend call has not been run against the real API. Do check 6 in step 8 before relying on it.

## 6. Sign in with Google (optional)

Lets you sign in to `/dashboard` with your Google account. Only the addresses you list get in. Keep `OWNER_PASSWORD` set as well if you want a fallback.

In the [Google Cloud Console](https://console.cloud.google.com/):

1. Pick or create a project from the project menu at the top.
2. Open **Google Auth Platform** (also reached from **APIs & Services › OAuth consent screen**). If asked, press **Get started** and fill in:
   - **App name** (for example `Spool`) and a **User support email**.
   - **Audience**: **External** (or **Internal** if your address is in a Google Workspace you administer).
   - **Contact information**: your email. Accept the policy and press **Create**.
3. Under **Audience**, either add your address under **Test users**, or press **Publish app**. Spool asks only for `openid` and `email`, which need no Google review. While the app is in testing, only test users can sign in.
4. Open **Clients** (or **APIs & Services › Credentials › Create credentials › OAuth client ID**) and press **Create client**:
   - **Application type**: **Web application**.
   - **Name**: anything, for example `Spool share`.
   - **Authorized redirect URIs**: `https://share.example.com/api/owner/google/callback`, using your `PUBLIC_BASE_URL`. Add `http://localhost:4455/api/owner/google/callback` too if you want it for local development.
   - **Authorized JavaScript origins**: leave empty.
5. Press **Create**. Copy the **Client ID** and **Client secret** now (download the JSON if offered). The secret may not be shown again.

In Vercel add these for **Production**, then redeploy:

| Variable               | Value                                                     |
| ---------------------- | --------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`     | the client ID, ending in `.apps.googleusercontent.com`    |
| `GOOGLE_CLIENT_SECRET` | the client secret                                         |
| `OWNER_GOOGLE_EMAILS`  | your Google address; separate several with commas         |

`PUBLIC_BASE_URL` must match the redirect URI you entered, or Google refuses the sign-in with `redirect_uri_mismatch`. The app will not start in production with only some of the three variables set. `/login` then shows **Sign in with Google**, plus the password form while `OWNER_PASSWORD` is set. Turning Google on signs existing browsers out once.

## 7. Mac app

Spool connects to spool.cam unless you change it. In **Spool › Settings**:

1. Open **Advanced: your own site or a pasted token** and set the address to `https://share.example.com`.
2. Press **Connect**. Your browser opens your site's `/connect` page; sign in (with Google or `OWNER_PASSWORD`) and approve this Mac. Spool stores its own token in the Keychain.

Each Mac gets its own token, listed under **Connected Macs** on the dashboard, where you can disconnect it. Pasting `SPOOL_API_TOKEN` under Advanced also works; **Test connection** calls `GET /api/v1/health`.

## 8. Check it works

```bash
export SPOOL=https://share.example.com TOKEN=…
curl -H "Authorization: Bearer $TOKEN" $SPOOL/api/v1/health
curl -sI $SPOOL/robots.txt | grep -i -E "x-robots-tag|content-security-policy"
```

Then share one short recording from the Mac app and check, in this order:

1. The upload finishes and you get a link.
2. The link plays in Safari and in Chrome, and seeking works.
3. A comment posts and shows on the timeline.
4. `/dashboard` shows the view after a few seconds of playback from a browser where you are not signed in.
5. Set a password in link settings; a private window shows the gate.
6. If you set up email: turn on "Ask viewers for their email", open the link in a private window, and confirm the code arrives and unlocks the video. The dashboard then shows "verified" next to the address. For Email me, press **Send a test email** and check it arrives.

7. If you set up Google sign-in: sign out, press **Sign in with Google** on `/login` and land on `/dashboard`. Then try an address that is not in `OWNER_GOOGLE_EMAILS` and confirm it is turned away.

If playback fails with a blocked request in the browser console, the bucket origin is missing from the CSP (rebuild with the `S3_*` variables set) or, on R2, the CORS rule does not list your origin.

## Updating

With the Git repository connected (Vercel → Project → Settings → Git, **Root Directory** `share`), every push to `main` deploys to production. Without it, run `vercel --prod` from the repository root.

When `supabase/schema.sql` changes, apply it before the new code goes live:

```bash
cd share && DATABASE_URL='postgres://…' npm run db:apply
```

## Running on your own server instead

Any machine with Node 20.9+ and a disk works with the local driver:

```bash
npm ci && npm run build
NODE_ENV=production PORT=3000 npm start    # with the env vars from step 3 set
```

Set `SPOOL_DATA_DIR` to a persistent folder, set `DATABASE_URL` or keep PGlite, and put a TLS reverse proxy in front that passes `Host`, `X-Forwarded-Proto` and `X-Forwarded-For` and allows large request bodies.

## Releasing the Mac app

The landing page's **Download for Mac** button (`/download`) hands out a
10-minute signed link to `releases/Spool.dmg` in the bucket: the disk image
with the drag-to-Applications window. Installed copies read `/appcast.xml`
(`releases/appcast.xml`) once a day and offer **Install Update** when a newer
build is listed (Sparkle).

```bash
brew install create-dmg                       # once
# once: the update signing key, kept in the login Keychain. Back it up with
#   mac/.build/artifacts/sparkle/Sparkle/bin/generate_keys -x sparkle-key.txt
git commit ...                                # the build number is the commit count
cd mac && ./release.sh "Library folders" "In-app updates"
```

`release.sh` builds, notarises and staples the app and disk image, signs the
disk image for Sparkle, writes `appcast.xml` and uploads both (bucket
`SPOOL_BUCKET`, default `spool-share`; site `SPOOL_SITE`, default
`https://spool.cam`). The public half of the key is `SUPublicEDKey` in
`build-app.sh`; losing the private half means installed copies can't take
updates any more.

The disk image window's background is `mac/dmg/background.html`; re-render it
with `node mac/dmg/render-bg.js` (needs Playwright), then rebuild the `.tiff`
with `tiffutil -cathidpicheck background.png background@2x.png -out background.tiff`.

Only the landing page is open to search engines (`robots.ts` and the
`X-Robots-Tag` header in `next.config.ts`). Share links, the dashboard and
the API stay out.
