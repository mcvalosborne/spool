#!/bin/bash
# Builds Spool.app from the Swift package. No Xcode needed, only the
# Command Line Tools. Usage: ./build-app.sh [--install] [--notarize] [--dmg]
#   --notarize  send the signed app to Apple and staple the ticket, so it
#               opens on any Mac. Needs the Developer ID certificate and a
#               notarytool profile (NOTARY_PROFILE, default "spool").
#   --dmg       also pack build/Spool.dmg: the window with the app, an arrow
#               and an Applications shortcut. Needs `brew install create-dmg`.
#               With --notarize the disk image is notarised and stapled too.
#   --universal also build for Intel and ship one app that runs on both.
set -euo pipefail
cd "$(dirname "$0")"

INSTALL=0; NOTARIZE=0; DMG=0; UNIVERSAL=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --notarize) NOTARIZE=1 ;;
    --dmg) DMG=1 ;;
    --universal) UNIVERSAL=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

VERSION="0.5.5"
# Sparkle compares CFBundleVersion, so it must grow with every release: use the commit count.
BUILD_NUMBER="$(git rev-list --count HEAD 2>/dev/null || echo 1)"
APP="build/Spool.app"

# The macOS 27 SDK turned SwiftUI's @State into a macro whose plugin only
# ships with Xcode, so Command Line Tools can't build against it. Use the
# newest 26.x SDK unless SDKROOT is already set.
if [ -z "${SDKROOT:-}" ]; then
  SDK26="$(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX26.*.sdk 2>/dev/null | sort -V | tail -1)"
  [ -n "$SDK26" ] && export SDKROOT="$SDK26"
fi

swift build -c release --product Spool
swift build -c release --product spoolctl
BIN="$(swift build -c release --show-bin-path)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
if [ "$UNIVERSAL" = 1 ]; then
  # Command Line Tools can't build two architectures in one go, so build the
  # Intel slice on its own and join the two with lipo.
  swift build -c release --product Spool --triple x86_64-apple-macosx15.0 --build-path .build/x86
  X86_BIN="$(swift build -c release --triple x86_64-apple-macosx15.0 --build-path .build/x86 --show-bin-path)"
  lipo -create "$BIN/Spool" "$X86_BIN/Spool" -output "$APP/Contents/MacOS/Spool"
else
  cp "$BIN/Spool" "$APP/Contents/MacOS/Spool"
fi
# Sparkle (in-app updates) ships inside the app.
mkdir -p "$APP/Contents/Frameworks"
ditto "$BIN/Sparkle.framework" "$APP/Contents/Frameworks/Sparkle.framework"
install_name_tool -add_rpath "@executable_path/../Frameworks" "$APP/Contents/MacOS/Spool" 2>/dev/null || true

# Icon
ICONSET="build/Spool.iconset"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  "$BIN/spoolctl" icon "$ICONSET/icon_${size}x${size}.png" "$size"
  "$BIN/spoolctl" icon "$ICONSET/icon_${size}x${size}@2x.png" "$((size * 2))"
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Spool.icns"
rm -rf "$ICONSET"

# In-app updates and the default share site are off unless the builder names
# their own. A build from source never checks spool.cam for updates or opens
# spool.cam's sign-in; release.sh sets these for the official download.
#   SPOOL_APPCAST_URL   where Sparkle reads appcast.xml
#   SPOOL_UPDATE_KEY    the Sparkle public EdDSA key that signs your updates
#   SPOOL_DEFAULT_SITE  the share site Connect opens when no address is typed
UPDATE_KEYS=""
if [ -n "${SPOOL_APPCAST_URL:-}" ] && [ -n "${SPOOL_UPDATE_KEY:-}" ]; then
  UPDATE_KEYS="  <key>SUFeedURL</key><string>${SPOOL_APPCAST_URL}</string>
  <key>SUPublicEDKey</key><string>${SPOOL_UPDATE_KEY}</string>
  <key>SUEnableAutomaticChecks</key><true/>
  <key>SUScheduledCheckInterval</key><integer>86400</integer>
"
elif [ -n "${SPOOL_APPCAST_URL:-}${SPOOL_UPDATE_KEY:-}" ]; then
  echo "Set both SPOOL_APPCAST_URL and SPOOL_UPDATE_KEY, or neither." >&2; exit 2
fi
SITE_KEY=""
if [ -n "${SPOOL_DEFAULT_SITE:-}" ]; then
  SITE_KEY="  <key>SpoolDefaultSite</key><string>${SPOOL_DEFAULT_SITE}</string>
"
fi

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Spool</string>
  <key>CFBundleDisplayName</key><string>Spool</string>
  <key>CFBundleIdentifier</key><string>app.spool.mac</string>
  <key>CFBundleExecutable</key><string>Spool</string>
  <key>CFBundleIconFile</key><string>Spool</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${BUILD_NUMBER}</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.video</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSCameraUsageDescription</key><string>Spool records your camera so your face can appear in your videos.</string>
  <key>NSMicrophoneUsageDescription</key><string>Spool records your microphone so your voice is in your videos.</string>
${UPDATE_KEYS}${SITE_KEY}  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>app.spool.mac.connect</string>
      <key>CFBundleURLSchemes</key><array><string>spool</string></array>
    </dict>
  </array>
</dict>
</plist>
PLIST

# Sign with a stable identity when one exists, so macOS keeps the Screen
# Recording permission across rebuilds. Prefer the Apple Developer ID
# certificate (with the hardened runtime, so the app can be notarised), then
# the self-signed "Spool Local Signing" one. Without either, sign ad hoc: the
# app runs fine, but each rebuild has to be allowed again in System Settings.
IDENTITY="${SPOOL_SIGN_IDENTITY:-}"
if [ -z "$IDENTITY" ]; then
  IDENTITY=$(security find-identity -v -p codesigning 2>/dev/null \
    | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -n 1)
fi
if [ -z "$IDENTITY" ] && security find-identity -p codesigning 2>/dev/null | grep -q '"Spool Local Signing"'; then
  IDENTITY="Spool Local Signing"
fi
# Sparkle's helpers are signed inside out, before the app (never --deep).
SPARKLE="$APP/Contents/Frameworks/Sparkle.framework"
sign_sparkle() {
  local opts=(--force --sign "$1")
  [ "$2" = runtime ] && opts+=(--options runtime --timestamp)
  codesign "${opts[@]}" "$SPARKLE/Versions/B/XPCServices/Installer.xpc"
  codesign "${opts[@]}" --preserve-metadata=entitlements "$SPARKLE/Versions/B/XPCServices/Downloader.xpc"
  codesign "${opts[@]}" "$SPARKLE/Versions/B/Autoupdate"
  codesign "${opts[@]}" "$SPARKLE/Versions/B/Updater.app"
  codesign "${opts[@]}" "$SPARKLE"
}
case "$IDENTITY" in
  "Developer ID Application:"*) sign_sparkle "$IDENTITY" runtime ;;
  "") sign_sparkle - ;;
  *) sign_sparkle "$IDENTITY" ;;
esac

case "$IDENTITY" in
  "Developer ID Application:"*)
    codesign --force --options runtime --timestamp \
      --entitlements Spool.entitlements --sign "$IDENTITY" "$APP"
    echo "Signed with: $IDENTITY (hardened runtime)" ;;
  "")
    codesign --force --sign - "$APP"
    echo "Signed ad hoc (no signing identity found)." ;;
  *)
    codesign --force --sign "$IDENTITY" "$APP"
    echo "Signed with: $IDENTITY" ;;
esac
codesign --verify --strict "$APP"

if [ "$NOTARIZE" = 1 ]; then
  case "$IDENTITY" in
    "Developer ID Application:"*) ;;
    *) echo "Notarising needs the Developer ID certificate." >&2; exit 1 ;;
  esac
  ZIP="build/Spool-notarize.zip"
  rm -f "$ZIP"
  ditto -c -k --keepParent "$APP" "$ZIP"
  echo "Sending to Apple for notarisation (usually a few minutes)…"
  xcrun notarytool submit "$ZIP" --keychain-profile "${NOTARY_PROFILE:-spool}" --wait
  rm -f "$ZIP"
  xcrun stapler staple "$APP"
  spctl --assess --type execute "$APP"
  echo "Notarised: opens on any Mac without a warning."
fi

if [ "$DMG" = 1 ]; then
  command -v create-dmg >/dev/null || { echo "Install create-dmg: brew install create-dmg" >&2; exit 1; }
  DMGFILE="build/Spool.dmg"
  STAGE="build/dmg-stage"
  rm -rf "$STAGE" "$DMGFILE"
  mkdir -p "$STAGE"
  ditto "$APP" "$STAGE/Spool.app"
  # Icon positions match the arrow drawn in dmg/background.html. The volume carries the version
  # ("Spool 0.5.5") so an old disk image left mounted can't be mistaken for the new one.
  create-dmg \
    --volname "Spool $VERSION" \
    --volicon "$APP/Contents/Resources/Spool.icns" \
    --background "dmg/background.tiff" \
    --window-pos 200 160 \
    --window-size 660 420 \
    --icon-size 112 \
    --text-size 13 \
    --icon "Spool.app" 180 215 \
    --hide-extension "Spool.app" \
    --app-drop-link 480 215 \
    --no-internet-enable \
    "$DMGFILE" "$STAGE"
  rm -rf "$STAGE"
  case "$IDENTITY" in
    "Developer ID Application:"*) codesign --force --timestamp --sign "$IDENTITY" "$DMGFILE" ;;
  esac
  if [ "$NOTARIZE" = 1 ]; then
    echo "Sending the disk image to Apple for notarisation…"
    xcrun notarytool submit "$DMGFILE" --keychain-profile "${NOTARY_PROFILE:-spool}" --wait
    xcrun stapler staple "$DMGFILE"
    spctl --assess --type open --context context:primary-signature "$DMGFILE"
  fi
  echo "Built $(pwd)/$DMGFILE"
fi

if [ "$INSTALL" = 1 ]; then
  rm -rf "/Applications/Spool.app"
  cp -R "$APP" "/Applications/Spool.app"
  # Signed with a stable certificate, macOS keeps the Screen Recording grant
  # across rebuilds. If a stale grant ever lingers, the app's Allow button
  # clears it (see PermissionsView.requestScreen).
  echo "Installed /Applications/Spool.app"
else
  echo "Built $(pwd)/$APP"
fi
