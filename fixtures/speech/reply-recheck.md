Good recheck: 49 of 53 confirmed, and the 4 leftovers plus 5 new defects are all real. Two of them matter most:

- **Overspend**: prefetch and playback each start their own request, so two run at once and the budget check sees neither. The fix is one request at a time with characters reserved up front.
- **`daemon stop` from a test root unloads your real daemon**: the stop command checks whether any launchd job is loaded, not whose root it belongs to. Codex caught this with a fake `launchctl`, so your installed daemon was not touched.

The rest: resume after a mid-stream failure anchors at the end of queued audio instead of what you actually heard, a retry can fire a billed request after shutdown, play lost its position parameters in the schema refactor, the spec promises config warnings the loader doesn't emit, and PR #2's checked-in schema is stale.

Rulings file, with my recommendation per row:

```
.local/review/06-fixes-recheck/rulings.md
```

Nine rows. Fill in the Ruling column and I'll apply them with regression tests, PR #2 first, then forward.
