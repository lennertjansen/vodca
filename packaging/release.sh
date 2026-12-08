#!/bin/sh
# Release build: VoDCA.app per architecture with the CLI inside, Developer ID signed with the
# hardened runtime, notarized and stapled, zipped with checksums into dist/release/.
# usage: packaging/release.sh [--no-notarize] [--unsigned] [--arch arm64|x86_64]
#   --unsigned            ad-hoc signature, same hardened runtime and entitlements, no notarization,
#                         into dist/release-unsigned/: for CI, which has no Developer ID (the Intel
#                         job tests these builds)
#   VODCA_SIGN_IDENTITY   signing identity (default: first Developer ID Application)
#   VODCA_NOTARY_PROFILE  notarytool keychain profile (default: vodca)
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
notarize=1
unsigned=0
archs="arm64 x86_64"
while [ $# -gt 0 ]; do
  case "$1" in
    --no-notarize) notarize=0 ;;
    --unsigned) unsigned=1; notarize=0 ;;
    --arch) archs="$2"; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
# What gets notarized is exactly one commit: captured once and exported to a private directory with
# freshly installed dependencies, so nothing in this checkout, ignored files included, can reach the
# build, even if it changes while the build runs. Trial builds use the working tree.
src="$root"
commit="$(git -C "$root" rev-parse HEAD)+working-tree"
if [ "$notarize" = 1 ]; then
  if [ -n "$(git -C "$root" status --porcelain)" ]; then
    echo "uncommitted changes, commit them or use --no-notarize for a trial build:" >&2
    git -C "$root" status --short >&2
    exit 1
  fi
  commit=$(git -C "$root" rev-parse HEAD)
  src=$(mktemp -d "${TMPDIR:-/tmp}/vodca-release.XXXXXX")
  trap 'rm -rf "$src"' EXIT
  git -C "$root" archive "$commit" | tar -x -C "$src"
  (cd "$src" && pnpm install --frozen-lockfile >/dev/null)
fi
version=$(node -p "require('$src/packages/vodca/package.json').version")
grep -q "\"$version\"" "$src/packages/vodca/src/version.ts" || { echo "version.ts disagrees with $version, run packaging/set-version.sh" >&2; exit 1; }
grep -q "\"$version\"" "$src/helper/Sources/VodcaHelper/main.swift" || { echo "helper version disagrees with $version" >&2; exit 1; }
if [ "$unsigned" = 1 ]; then
  identity="-"
else
  identity="${VODCA_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')}"
  [ -n "$identity" ] || { echo "no Developer ID identity" >&2; exit 1; }
fi
profile="${VODCA_NOTARY_PROFILE:-vodca}"
# Notarization needs secure timestamps; a local trial build does without.
ts="--timestamp"
[ "$notarize" = 1 ] || ts="--timestamp=none"

# Unsigned builds never land where release artifacts live.
out="$root/dist/release"
[ "$unsigned" = 1 ] && out="$root/dist/release-unsigned"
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
  (cd "$src/packages/vodca" && pnpm exec bun build --compile --target="$bun_target" --outfile "$app/Contents/MacOS/vodca" src/cli/main.ts >/dev/null)
  (cd "$src/helper" && swift build -c release --arch "$arch" --product vodca-helper >/dev/null)
  cp "$(cd "$src/helper" && swift build -c release --arch "$arch" --show-bin-path)/vodca-helper" "$app/Contents/MacOS/vodca-helper"
  sed "s/@VERSION@/$version/g" "$src/packaging/Info.plist.in" > "$app/Contents/Info.plist"
  [ -f "$src/packaging/AppIcon.icns" ] && cp "$src/packaging/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
  # The app carries MIT, BSD and LGPL licensed code: those notices and my own license travel with it.
  cp "$src/LICENSE" "$src/THIRD_PARTY_NOTICES.md" "$app/Contents/Resources/"
  # Inner executable first, then the bundle (which signs its main executable, the helper).
  codesign --force --sign "$identity" --options runtime $ts --identifier dev.vodca.cli \
    --entitlements "$src/packaging/cli.entitlements" "$app/Contents/MacOS/vodca"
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
done
echo "$commit" > "$out/COMMIT"
VODCA_RELEASE_DIR="$out" VODCA_VERSION="$version" "$root/packaging/sums.sh"
