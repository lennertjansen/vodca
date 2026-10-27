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
