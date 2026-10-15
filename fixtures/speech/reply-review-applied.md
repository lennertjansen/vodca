I applied all 15 of Codex's findings on PR #2, each with a regression test that reproduces Codex's scenario. CI is green on PRs #2, #3 and #4.

**What changed in PR #2:**
- **Hook:** it no longer touches the socket. It writes the spool file and exits, with a median under 50 ms that the tests now enforce. A stalled daemon can't hold up Claude Code anymore.
- **One daemon only:** a second daemon now refuses to start, and a stale lock left by a crashed daemon is taken over. Your installed daemon already runs this, and a second `vodca daemon run` gets refused.
- **Bad input:** envelopes with unknown agents (including `__proto__`) or invalid timestamps are quarantined instead of crashing the daemon.
- **Socket handling:** lines are capped by real byte size and every message is checked against the schemas. Shutdown no longer waits on idle clients.
- **Inbox:** order stays the same across restarts, and old items are pruned hourly even when the daemon is idle.
- **Docs:** the PR description and my local spec are updated. My brief's wrong claim about duplicates (Codex's R2) is corrected.

**Also done:**
- The fixes are merged forward into PR #3.
- Two of my own tests were flaky on CI because they used fixed sleeps. They now wait on conditions and passed eight parallel runs.
- **New PR #4** adds seek, rewind and speed. Its brief for Codex is in `.local/review/05-transport/brief.md`.

**Merge order:** #2, then #3, then #4. They're stacked, so squash-merging #2 will make #3 show #2's changes again. Tell me after each merge and I'll update the next branch onto main.

**Ready for Codex:** PR #3 (`.local/review/04-playback/brief.md`), PR #4 (`.local/review/05-transport/brief.md`) and the spec (`.local/review/02-spec/brief.md`).

I still need your verdict on the speed test from earlier. How did 1.5x and 1.25x sound, and were the switches and the rewind clean? That decides whether I start on hotkeys and selected-text capture next.
