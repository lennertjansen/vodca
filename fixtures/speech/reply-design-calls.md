The three rulings files are ready. Each has one row per Codex finding and my recommendation filled in:

```
.local/review/04-playback/rulings.md    (PR #3, 18 rows)
.local/review/05-transport/rulings.md   (PR #4, 8 rows)
.local/review/02-spec/rulings.md        (spec, 12 rows)
```

I agree with all 38 findings. Most are clear bugs with obvious fixes. Four rows are real design calls, so look at those before typing `accept`:

- **Who keeps the audio for replay** (spec 4, PR #3 #10): I recommend the daemon owns it, and the helper only holds a few seconds of queued audio. The daemon then re-sends audio on speed changes, device resume and reconnect. The alternative, a full copy in the helper, duplicates memory and splits responsibility.
- **Retries** (spec 2, PR #3 #7): this splits by error type.
  - Bad key or exhausted quota never retries.
  - Rate limits and server errors retry automatically, but only before any audio of that segment has played, so you never hear a repeat.
  - A failure mid-segment pauses at the last complete sentence, and resume continues from there.
- **Seeking past what's been synthesized** (spec 6): it lands at the start of the next segment and flags the result as approximate. Exact seeking isn't possible until that audio exists.
- **Character limits** (PR #3 #2): the daily budget gets enforced now instead of in M6, because the config already advertises it.

One finding also hits the hotkey work you just paused. The clipboard restore check I wrote compares a value with itself, so it always restores, even over a copy you made in the meantime. That gets fixed with spec 9.

When you've filled them in, I'll apply them in order: PR #3, then #4, then merge forward into the hotkey branch. Each fix starts from a failing test.
