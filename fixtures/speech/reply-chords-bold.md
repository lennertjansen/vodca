All three changes are built, tested and installed on your machine. `vodca doctor` shows the new chord registered.

**What changed:**
- **⌃⌥⌘P (play/pause)** never interrupts. It pauses or resumes whatever is playing, selections included. With nothing playing, it plays the latest agent reply from where you left off, and your spoken selections no longer count as "latest".
- **⌃⌥⌘R (new: read latest reply)** replaces whatever is playing and reads the newest agent reply from the start. `vodca read` does the same from the terminal.
- **⌃⌥⌘S starts faster.** Capture now fires the moment you release the chord instead of polling for the keys, and playback starts after 80 ms of buffered audio instead of 200 ms. That should save roughly 150 to 250 ms.
- **Speed HUD:** ⌃⌥⌘↑ and ⌃⌥⌘↓ flash the new speed, for example "1.25x", in a small overlay near the bottom of the screen for under a second. It never takes focus. A cleaner version is pinned for the M7 player.

All suites pass: unit, 35 E2E and 17 Swift tests.

Please run one more quick round:
1. Is ⌃⌥⌘S noticeably snappier?
2. Speak a selection, pause it with ⌃⌥⌘P, and resume it with ⌃⌥⌘P.
3. Stop with ⌃⌥⌘., then press ⌃⌥⌘P: it should play the latest agent reply.
4. Press ⌃⌥⌘R while anything is playing.
5. Press ⌃⌥⌘↑ a few times: is the HUD fine or too much?

If that's all good, I'll open the M3 PR and write the Codex brief.
