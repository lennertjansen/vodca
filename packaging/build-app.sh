#!/bin/sh
# Builds VoDCA.app: the helper as a menu bar app with the floating player, signed with the Developer
# ID identity. Same identifier as the bare helper (dev.vodca.helper), so macOS keeps its
# Accessibility grant.
# usage: packaging/build-app.sh [identity]   prints the path of the executable inside the app
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
identity="${1:-${VODCA_SIGN_IDENTITY:-}}"
if [ -z "$identity" ]; then
  identity=$(security find-identity -v -p codesigning | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')
fi
[ -n "$identity" ] || { echo "no Developer ID identity found, pass one as the first argument" >&2; exit 1; }
cd "$root/helper"
swift build -c release --product vodca-helper >/dev/null
bin=.build/release/vodca-helper
version=$("$bin" version | awk '{print $2}')
app="$root/dist/VoDCA.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp "$bin" "$app/Contents/MacOS/vodca-helper"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>dev.vodca.helper</string>
  <key>CFBundleName</key><string>VoDCA</string>
  <key>CFBundleDisplayName</key><string>VoDCA</string>
  <key>CFBundleExecutable</key><string>vodca-helper</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign "$identity" --options runtime --timestamp=none "$app"
codesign --verify --strict "$app"
codesign -dv "$app" 2>&1 | grep -E 'Identifier|TeamIdentifier' >&2
echo "$app/Contents/MacOS/vodca-helper"
