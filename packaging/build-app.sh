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
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$root/packaging/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
cp "$root/LICENSE" "$root/THIRD_PARTY_NOTICES.md" "$app/Contents/Resources/"
cp "$bin" "$app/Contents/MacOS/vodca-helper"
sed "s/@VERSION@/$version/g" "$root/packaging/Info.plist.in" > "$app/Contents/Info.plist"
codesign --force --sign "$identity" --options runtime --timestamp=none "$app"
codesign --verify --strict "$app"
codesign -dv "$app" 2>&1 | grep -E 'Identifier|TeamIdentifier' >&2
echo "$app/Contents/MacOS/vodca-helper"
