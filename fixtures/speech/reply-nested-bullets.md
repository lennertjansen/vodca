I applied all 38 accepted findings, each with a regression test, and CI is green on PRs #2, #3 and #4. Your installed daemon and helper are rebuilt from the latest code, `vodca doctor` passes every check, and a real sentence played through ElevenLabs.

**Biggest changes:**
- **Playback controller rebuilt (PR #3):**
  - Overlapping plays can no longer leave a stream open.
  - The daemon keeps at most 3 s of audio queued ahead in the helper.
  - After device loss, sleep, a reconnect or an error, nothing resumes on its own. When you resume, playback continues from a saved position that also survives a daemon restart.
  - Rate-limit and server errors retry only before any audio of that segment has played.
  - The daily character budget is enforced, and usage counts characters and credits separately.
- **Requests are never cancelled.** Cancelled requests are billed in full, so an unneeded one finishes into the cache instead. That also fixed the seek double-billing.
- **Helper sink rebuilt (PR #4):** the last words are no longer cut at higher speeds, and positions account for the stretcher's delay. A speed change resumes from the exact frame, and device loss holds the position at any speed.
- **Protocol:** every method now has a schema, the Swift and TypeScript tests share the same fixtures, and CI catches schema drift.

**Bugs the new tests caught along the way:**
- A SIGHUP sent right after startup could kill the daemon. Fixed.
- The hook had become slow because it loaded the whole bundle on every agent turn. Startup dropped from 25.6 ms to 8.2 ms here, and CI had measured 59 ms against the 50 ms budget.
- On the hotkey branch, the clipboard restore compared a value with itself, so it would overwrite a newer copy. It now restores only while the clipboard still holds our own copy, and abandons the capture if focus moved.

**Next:**
1. **Codex re-check:** point it at `.local/review/06-fixes-recheck/brief.md`. It confirms each finding is resolved on the current branch heads. If it's clean, you can merge #2, then #3, then #4, and I'll rebase each next one onto main.
2. **Hotkey test (still paused):** everything is installed with the fixes. Try ⌃⌥⌘S on a selection in Ghostty and in Zed's agent panel, plus ⌃⌥⌘P, ⌃⌥⌘←/→ and ⌃⌥⌘↑/↓, then tell me what happened.
