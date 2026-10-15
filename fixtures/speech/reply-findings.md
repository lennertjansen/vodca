I agree with all 8 of Codex's findings on PR #5.

**The serious one:** with nothing selected, ⌃⌥⌘S sends a Cmd+C that copies nothing. If you copied something yourself during the next 400 ms, the helper took that for the selection. It then spoke your copy, which sends it to ElevenLabs, and wiped it from the clipboard by restoring the old one. My fix uses an input signal the synthetic copy can't fake: macOS's record of real keyboard and mouse presses. If you press anything, or focus moves, after the synthetic Cmd+C, the capture is treated as not ours, so nothing is spoken and nothing is restored.

**The rest are smaller:**
- **⌃⌥⌘P after a selection:** it restarted the reply from zero instead of where you left it.
- **Two ⌃⌥⌘S presses in quick succession:** they could swap each other's text.
- **Fast speed presses:** they could skip a step, so three presses landed on 1.25 instead of 1.4.
- **HUD:** a fading HUD could hide the next speed you pressed.
- **Chord cleanup:** some unused chord data gets removed.
- **Spec:** it gets the M3 decisions. On a config reload the helper will also pick up chord changes, which it currently does only on reconnect.

Rulings file, one row per finding with my recommendation:

```
.local/review/07-hotkeys/rulings.md
```

Fill in the Ruling column, or tell me "accept all", and I'll apply them with a failing test first for each.
