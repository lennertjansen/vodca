The flow is hook -> spool -> daemon, and a cache hit => zero requests.

Run `pnpm check && pnpm test` or skip it with `true || false`.

It took ~300 ms, ≈ 2 s at worst, ≥ 3 retries and ≤ 5 rows. PRs #1-6 are merged.

Press ⌃⌥⌘S to speak and ⌘⇧↵ to save and continue.
