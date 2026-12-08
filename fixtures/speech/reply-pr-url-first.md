PR #5 is open and CI is green: https://github.com/someuser/shrink/pull/5

Before opening it I fixed both things you reported. The build on your machine already has the fixes.

- **1.1x down didn't reach 1x:** the resizer stores the scale as a 32-bit float, so 1.1 came back as 1.10000002. The preview wrote that value into the preset, and stepping down from there landed on 1.1 again. Now only the scale you chose counts, and steps ignore float noise. A regression test reproduced the bug first and passes with the fix.
- **Watermark opacity:** the overlay is now a light gray tint with white text, so what's behind it stays visible.

It's ready for you to look at. The summary is here:

```
docs/notes/scale-steps.md
```

The summary covers the rounding and aspect ratio edge cases, the new step sizes, and the changed `--fit` and `--fill` behavior. It also lists known gaps: presets don't reload while a batch is running, and there's no preset editor until the next release.
