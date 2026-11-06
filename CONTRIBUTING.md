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

```sh
pnpm build:bin                                  # dist/vodca
helper=$(packaging/build-app.sh)               # dist/VoDCA.app: menu bar app + player, Developer ID signed
./dist/vodca daemon install
./dist/vodca helper install --bin "$helper"
./dist/vodca hooks install claude-code
./dist/vodca doctor
```

The ElevenLabs key comes from `ELEVENLABS_API_KEY` or the Keychain item `vodca` / `elevenlabs`. Undo with the matching `uninstall` commands.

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
