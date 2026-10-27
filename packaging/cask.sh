#!/bin/sh
# Writes the Homebrew cask for the release in dist/release/ (run after packaging/release.sh).
# usage: packaging/cask.sh > ../homebrew-vodca/Casks/vodca.rb
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(node -p "require('$root/packages/vodca/package.json').version")
sums="$root/dist/release/SHA256SUMS"
arm=$(grep "VoDCA-$version-arm64.zip" "$sums" | cut -d' ' -f1)
intel=$(grep "VoDCA-$version-x86_64.zip" "$sums" | cut -d' ' -f1)
[ -n "$arm" ] && [ -n "$intel" ] || { echo "no checksums for $version in $sums" >&2; exit 1; }
cat <<CASK
cask "vodca" do
  arch arm: "arm64", intel: "x86_64"

  version "$version"
  sha256 arm:   "$arm",
         intel: "$intel"

  url "https://github.com/lennertjansen/vodca/releases/download/v#{version}/VoDCA-#{version}-#{arch}.zip"
  name "VoDCA"
  desc "Reads coding agent replies aloud and speaks selected text"
  homepage "https://github.com/lennertjansen/vodca"

  depends_on macos: ">= :sonoma"

  app "VoDCA.app"
  binary "#{appdir}/VoDCA.app/Contents/MacOS/vodca"

  # Hooks out of the agent configs (restored as they were) and launch agents removed, before the
  # app goes away.
  uninstall script: {
    executable: "#{appdir}/VoDCA.app/Contents/MacOS/vodca",
    args:       ["uninstall"],
  }

  zap trash: [
    "~/.config/vodca",
    "~/Library/Application Support/vodca",
    "~/Library/Caches/vodca",
    "~/Library/Logs/vodca",
  ]

  caveats <<~EOS
    Run this once to store your ElevenLabs key, start VoDCA at login and hook up your agents:
      vodca setup
  EOS
end
CASK
