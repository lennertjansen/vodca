# Contributing

## Toolchain

- Node 26, pnpm 11. `corepack enable` or install pnpm yourself.
- Bun is a pinned dev dependency, used only to compile the single binary.
- Xcode command line tools with Swift 6 for the helper.

## Commands

```sh
pnpm install
pnpm check        # biome + tsc
pnpm test         # node:test
pnpm build:bin    # compiled vodca binary into dist/
cd helper && swift build
```

## Conventions

- Strict TypeScript. `node:` APIs only, no runtime-specific imports. Tests run under Node, the shipped binary is compiled with Bun.
- Plain dashes, no em dashes.
- Commit messages: short imperative subject, no trailers.
