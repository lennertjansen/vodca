I fixed all 15 of the bugs filed against PR #2, each with a regression test that reproduces the reported steps. CI is green on PRs #2, #3 and #4.

**What changed in PR #2:**
- **Redirect:** it no longer touches the database. It reads the cache and returns, with a median under 50 ms that the tests now enforce. A stalled database can't hold up a visitor anymore.
- **One writer only:** a second writer now refuses to start, and a stale lock left by a crashed process is taken over. Your local server already runs this, and a second `shortlinks serve` gets refused.
- **Bad input:** requests with unknown fields (including `__proto__`) or invalid expiry dates are rejected instead of crashing the server.
- **Request handling:** bodies are capped by real byte size and every payload is checked against the schemas. Shutdown no longer waits on idle connections.
- **Link list:** order stays the same across restarts, and expired links are pruned hourly even when the server is idle.
- **Docs:** the PR description and the API reference are updated. The README's wrong claim about duplicate slugs (issue #14) is corrected.

**Also done:**
- The fixes are merged forward into PR #3.
- Two of my own tests were flaky on CI because they used fixed sleeps. They now wait on conditions and passed eight parallel runs.
- **New PR #4** adds custom slugs, expiry and QR codes. Its notes are in `docs/notes/custom-slugs.md`.

**Merge order:** #2, then #3, then #4. They're stacked, so squash-merging #2 will make #3 show #2's changes again. Tell me after each merge and I'll update the next branch onto main.

**Ready to look at:** PR #3 (`docs/notes/click-stats.md`), PR #4 (`docs/notes/custom-slugs.md`) and the API reference (`docs/api/reference.md`).

I still need your answer on the QR test from earlier. How did the 1.5x and 1.25x sizes scan, and were the logo and the border clean? That decides whether I start on custom domains and bulk import next.
