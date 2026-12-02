#!/bin/bash
# Publishes a new Spool for download and as an in-app update.
#   ./release.sh "What changed" "Another change"
# Builds, notarises and staples Spool.dmg, signs it for Sparkle (the key lives in
# the login Keychain, made once with Sparkle's generate_keys), writes appcast.xml
# and uploads both to the R2 bucket. Spool checks <site>/appcast.xml daily and
# offers "Install Update". Commit first: the build number is the commit count.
set -euo pipefail
cd "$(dirname "$0")"
BUCKET="${SPOOL_BUCKET:-spool-share}"
SITE="${SPOOL_SITE:-https://spool.cam}"
# The official build checks this site for updates. It doesn't connect to it by default: spool.cam
# is one person's share site, and everyone else shares from their own.
export SPOOL_APPCAST_URL="${SPOOL_APPCAST_URL:-$SITE/appcast.xml}"
export SPOOL_UPDATE_KEY="${SPOOL_UPDATE_KEY:-ndG1zuY9mj5iaRomo/mdq+7TWlNICzdIdTn7P7ziRgc=}"
export SPOOL_DEFAULT_SITE="${SPOOL_DEFAULT_SITE:-}"

./build-app.sh --universal --notarize --dmg

PLIST=build/Spool.app/Contents/Info.plist
VERSION=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$PLIST")
BUILD=$(/usr/libexec/PlistBuddy -c "Print CFBundleVersion" "$PLIST")
# Prints: sparkle:edSignature="…" length="…"
SIGNATURE=$(.build/artifacts/sparkle/Sparkle/bin/sign_update build/Spool.dmg)
DATE=$(LC_ALL=C date -u "+%a, %d %b %Y %H:%M:%S +0000")

escape() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
ITEMS=""
if [ $# -eq 0 ]; then set -- "Fixes and improvements."; fi
for note in "$@"; do ITEMS+="<li>$(escape "$note")</li>"; done

cat > build/appcast.xml <<XML
<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Spool</title>
    <link>${SITE}/appcast.xml</link>
    <item>
      <title>Spool ${VERSION}</title>
      <pubDate>${DATE}</pubDate>
      <sparkle:version>${BUILD}</sparkle:version>
      <sparkle:shortVersionString>${VERSION}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>15.0</sparkle:minimumSystemVersion>
      <description><![CDATA[<ul>${ITEMS}</ul>]]></description>
      <enclosure url="${SITE}/download?build=${BUILD}" type="application/x-apple-diskimage" ${SIGNATURE}/>
    </item>
  </channel>
</rss>
XML

# Wrangler looks for its login relative to the working folder, so run it from a clean one.
OUT="$(pwd)/build"
(
  cd "$(mktemp -d)"
  npx -y wrangler r2 object put "$BUCKET/releases/Spool.dmg" --file "$OUT/Spool.dmg" \
    --content-type application/x-apple-diskimage --remote
  npx -y wrangler r2 object put "$BUCKET/releases/appcast.xml" --file "$OUT/appcast.xml" \
    --content-type application/xml --remote
)
echo "Released Spool ${VERSION} (build ${BUILD})."
