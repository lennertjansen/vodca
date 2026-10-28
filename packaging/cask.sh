#!/bin/sh
# Writes the Homebrew cask for the release in dist/release/ (run after packaging/release.sh).
# usage: packaging/cask.sh > ../homebrew-vodca/Casks/vodca.rb
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(node -p "require('$root/packages/vodca/package.json').version")
sums="$root/dist/release/SHA256SUMS"
# Exactly one well-formed checksum per architecture, or no cask (review 13).
sum_for() {
  lines=$(grep -E "^[0-9a-f]{64}  VoDCA-$version-$1\.zip\$" "$sums" || true)
  n=$(printf '%s' "$lines" | grep -c . || true)
  [ "$n" = 1 ] || { echo "need exactly one checksum for VoDCA-$version-$1.zip in $sums, found $n" >&2; exit 1; }
  printf '%s' "$lines" | cut -d' ' -f1
}
arm=$(sum_for arm64)
intel=$(sum_for x86_64)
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

  depends_on macos: :sonoma

  app "VoDCA.app"
  binary "#{appdir}/VoDCA.app/Contents/MacOS/vodca"

  # Homebrew runs uninstall steps on upgrade too, so the cask removes nothing itself: hooks and
  # launch agents point at the stable vodca path and survive an upgrade. After install or upgrade,
  # the daemon and app (if set up) restart on the new build (review 13).
  postflight do
    system_command "#{appdir}/VoDCA.app/Contents/MacOS/vodca", args: ["restart"]
  end

  zap trash: [
    "~/.config/vodca",
    "~/Library/Application Support/vodca",
    "~/Library/Caches/vodca",
    "~/Library/Logs/vodca",
  ]

  caveats <<~EOS
    Run this once to store your ElevenLabs key, start VoDCA at login and hook up your agents:
      vodca setup

    To remove VoDCA for good, take its hooks out of your agents first, then the app:
      vodca uninstall
      brew uninstall --cask vodca
  EOS
end
CASK
