## What I changed

I moved the parser into its own module and added two tests.

- `parse()` now rejects empty input
- the CLI prints a usage line on bad arguments, see [the docs](https://example.com/docs)

```ts
export function parse(input: string) {
  if (!input) throw new Error("empty");
}
```

> Note: nothing else was touched.

| col | val |
|---|---|
| a | 1 |

Next I would wire this into the daemon. ~~Old plan dropped.~~ **Done** for now 🎉.
