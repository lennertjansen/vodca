#!/bin/sh
# Builds the helper in release mode and signs it with the Developer ID identity.
# usage: packaging/sign-helper.sh [identity]
set -eu
cd "$(dirname "$0")/../helper"
identity="${1:-${VODCA_SIGN_IDENTITY:-}}"
if [ -z "$identity" ]; then
  identity=$(security find-identity -v -p codesigning | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')
fi
[ -n "$identity" ] || { echo "no Developer ID identity found, pass one as the first argument" >&2; exit 1; }
swift build -c release --product vodca-helper >/dev/null
bin=.build/release/vodca-helper
codesign --force --sign "$identity" --identifier dev.vodca.helper --options runtime --timestamp=none "$bin"
codesign -dv "$bin" 2>&1 | grep -E 'Identifier|TeamIdentifier' >&2
echo "$PWD/$bin"
