All 8 findings on PR #5 are fixed, with a regression test for each. CI is green and your installed daemon and helper are rebuilt with `vodca doctor` all green.

- **Clipboard safety (the serious one):** a clipboard change now only counts as the selection if no real key or mouse press happened after the synthetic Cmd+C, and focus didn't move. If you copy something while a capture is running, it isn't spoken and isn't overwritten.
- **One capture at a time:** a second ⌃⌥⌘S during a running capture is ignored until it finishes.
- **⌃⌥⌘P after a selection:** it now resumes the reply from its saved position. The outgoing item's place is also saved before anything replaces it.
- **Quick speed presses:** each step is read and applied as one operation, so three fast presses land on 1.4.
- **HUD:** an older fade can no longer hide a newer speed.
- **Config reload:** chords and skip seconds now reload with the config, not only when the helper reconnects.
- **Spec and cleanup:** the spec now has the M3 chord table, the capture ownership rules with their acceptance tests, and the config keys. The unused chord fields are removed.

**Also fixed:** CI caught a timing flake in an older E2E test, which ran `vodca play` before the daemon had picked up the hook's spool file. The test now waits for it.

PR #5 can be merged. Use "Create a merge commit" or squash, either works now that it's a single branch on main. If you want Codex to verify the fixes first, point it at `.local/review/07-hotkeys/` with the same instruction as last time.

After the merge, next up is M4: better speech rendering for code blocks, tables, file paths and identifiers, plus secret redaction.
