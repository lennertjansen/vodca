PR #5 is open and CI is green: https://github.com/someuser/vodca/pull/5

Before opening it I fixed both things you reported. Your installed daemon and helper already have the fixes.

- **1.1x down didn't reach 1x:** the helper reports speed as a 32-bit float, so 1.1 came back as 1.10000002. Position updates wrote that value into the state, and stepping down from there landed on 1.1 again. Now only the speed you chose counts, and steps ignore float noise. A regression test reproduced the bug first and passes with the fix.
- **HUD translucency:** the blurred background is now a light dark tint with white text, so what's behind it stays readable.

Codex can review it now. The brief is here:

```
.local/review/07-hotkeys/brief.md
```

The brief points Codex at the clipboard and focus edge cases, the key-release trigger, and the new play/pause and read-latest semantics. It also flags known gaps: chords don't reload on a config reload, and there's no chord recorder until M7.
