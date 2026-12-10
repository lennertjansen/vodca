# Contributing

## Toolchain

- Node 26, pnpm 11. `corepack enable` or install pnpm yourself.
- Bun is a pinned dev dependency, used only to compile the single binary.
- Xcode command line tools with Swift 6 for the helper.

## Commands

```sh
pnpm install
pnpm check        # biome + tsc
pnpm test         # unit and integration, node:test
pnpm build:bin    # compiled vodca binary into dist/
pnpm e2e          # builds, then black-box tests against dist/vodca
cd helper && swift build && swift test
```

## Running it for real from a checkout

The app has to be code signed: macOS ties the Accessibility grant to the signature. With a Developer ID Application certificate in your Keychain:

```sh
pnpm build:bin                                  # dist/vodca
helper=$(packaging/build-app.sh)               # dist/VoDCA.app: menu bar app + player, Developer ID signed
./dist/vodca daemon install
./dist/vodca helper install --bin "$helper"
./dist/vodca hooks install claude-code
./dist/vodca doctor
```

`packaging/build-app.sh` stops without that certificate. Without one, build an ad-hoc signed app instead, with the CLI inside it:

```sh
packaging/release.sh --unsigned --arch "$(uname -m)"
bin="dist/release-unsigned/$(uname -m)/VoDCA.app/Contents/MacOS"
"$bin/vodca" daemon install
"$bin/vodca" helper install                     # finds vodca-helper next to it
"$bin/vodca" hooks install claude-code
"$bin/vodca" doctor
```

Limits of the ad-hoc build: its signature is just the hash of that build, so macOS sees every rebuild as a different app and the Accessibility grant does not survive one. Grant it again after each rebuild (and remove the stale entry in System Settings). Only speak-selection needs the grant; everything else works without it. It is not notarized either, so it is for the Mac that built it, not for handing to someone else.

The ElevenLabs key: a daemon running under launchd, which is what `daemon install` and `vodca setup` give you, finds it only in the Keychain item `vodca` / `elevenlabs`. `vodca setup` stores it there; so does `security add-generic-password -U -s vodca -a elevenlabs -w`, which asks for it. `ELEVENLABS_API_KEY` works only for a daemon you start by hand with `vodca daemon run`, in that same shell.

Undo with the matching `uninstall` commands.

## Conventions

- Strict TypeScript. `node:` APIs only, no runtime-specific imports. Tests run under Node, the shipped binary is compiled with Bun.
- Plain dashes, no em dashes.
- Commit messages: short imperative subject, no trailers.
- `VODCA_HOME=<dir>` points every path (config, socket, spool, inbox, cache, logs) at one directory. Tests rely on it.

## Releasing

```sh
packaging/set-version.sh 0.2.0                  # CLI, packages and helper; a test checks they agree
xcrun notarytool store-credentials vodca        # once: Apple ID, team ID, app-specific password
packaging/release.sh                            # dist/release/VoDCA-<version>-<arch>.zip + SHA256SUMS
```

Each zip holds `VoDCA.app` with both executables in `Contents/MacOS`: `vodca-helper` (the app) and `vodca` (the CLI). Both are Developer ID signed with the hardened runtime; the CLI also carries the JIT entitlements its JavaScript engine needs (`packaging/cli.entitlements`). The app is notarized and stapled. A notarized build refuses uncommitted changes, then builds from a private export of that one commit with freshly installed dependencies, so nothing else in the checkout can reach it; the commit is recorded in `dist/release/COMMIT`. `--no-notarize` makes a local trial build. `--unsigned` makes an ad-hoc signed one in `dist/release-unsigned/`, for CI: the `intel-build` job cross-compiles the x86_64 app that way and the `intel` job runs the smoke test and the E2E suite on it on an Intel runner, with `VODCA_PERF_SCALE=2` for that slower machine. `swift packaging/make-icon.swift` redraws the icon.
