#!/bin/sh
# Release build: VoDCA.app per architecture with the CLI inside, Developer ID signed with the
# hardened runtime, notarized and stapled, zipped with checksums into dist/release/.
# usage: packaging/release.sh [--no-notarize] [--arch arm64|x86_64]
#   VODCA_SIGN_IDENTITY   signing identity (default: first Developer ID Application)
#   VODCA_NOTARY_PROFILE  notarytool keychain profile (default: vodca)
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
notarize=1
archs="arm64 x86_64"
while [ $# -gt 0 ]; do
  case "$1" in
    --no-notarize) notarize=0 ;;
    --arch) archs="$2"; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
version=$(node -p "require('$root/packages/vodca/package.json').version")
grep -q "\"$version\"" "$root/packages/vodca/src/version.ts" || { echo "version.ts disagrees with $version, run packaging/set-version.sh" >&2; exit 1; }
grep -q "\"$version\"" "$root/helper/Sources/VodcaHelper/main.swift" || { echo "helper version disagrees with $version" >&2; exit 1; }
identity="${VODCA_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')}"
[ -n "$identity" ] || { echo "no Developer ID identity" >&2; exit 1; }
profile="${VODCA_NOTARY_PROFILE:-vodca}"
# Notarization needs secure timestamps; a local trial build does without.
ts="--timestamp"
[ "$notarize" = 1 ] || ts="--timestamp=none"

out="$root/dist/release"
mkdir -p "$out"
for arch in $archs; do
  case "$arch" in
    arm64) bun_target=bun-darwin-arm64 ;;
    x86_64) bun_target=bun-darwin-x64 ;;
    *) echo "unknown arch $arch" >&2; exit 2 ;;
  esac
  echo "== $arch" >&2
  work="$out/$arch"
  rm -rf "$work"
  app="$work/VoDCA.app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
  (cd "$root/packages/vodca" && pnpm exec bun build --compile --target="$bun_target" --outfile "$app/Contents/MacOS/vodca" src/cli/main.ts >/dev/null)
  (cd "$root/helper" && swift build -c release --arch "$arch" --product vodca-helper >/dev/null)
  cp "$(cd "$root/helper" && swift build -c release --arch "$arch" --show-bin-path)/vodca-helper" "$app/Contents/MacOS/vodca-helper"
  sed "s/@VERSION@/$version/g" "$root/packaging/Info.plist.in" > "$app/Contents/Info.plist"
  [ -f "$root/packaging/AppIcon.icns" ] && cp "$root/packaging/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
  # Inner executable first, then the bundle (which signs its main executable, the helper).
  codesign --force --sign "$identity" --options runtime $ts --identifier dev.vodca.cli \
    --entitlements "$root/packaging/cli.entitlements" "$app/Contents/MacOS/vodca"
  codesign --force --sign "$identity" --options runtime $ts "$app"
  codesign --verify --strict --deep "$app"
  zip="$out/VoDCA-$version-$arch.zip"
  rm -f "$zip"
  ditto -c -k --keepParent "$app" "$zip"
  if [ "$notarize" = 1 ]; then
    xcrun notarytool submit "$zip" --keychain-profile "$profile" --wait >&2
    xcrun stapler staple "$app" >&2
    rm -f "$zip"
    ditto -c -k --keepParent "$app" "$zip"
    spctl --assess --type execute "$app" >&2
  fi
  (cd "$out" && shasum -a 256 "$(basename "$zip")") >> "$out/SHA256SUMS.tmp"
done
sort -u "$out/SHA256SUMS.tmp" > "$out/SHA256SUMS" && rm -f "$out/SHA256SUMS.tmp"
cat "$out/SHA256SUMS"
