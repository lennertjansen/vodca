Write your rulings here:

```
.local/review/03-daemon-ingest/rulings.md
```

It has one row per Codex finding, with my recommendation already filled in. Put `accept`, `reject` or `change: ...` in the empty Ruling column and tell me when you're done. I'll fix only what you accept, writing a regression test first for each fix. Accepting everything as recommended means typing `accept` in all 15 rows.

This is now a standing step: both local briefs say I write a rulings file for every review. I also pointed the Codex brief at reference files that actually exist; it had been looking for a design doc and decisions file that were never created.

Still waiting on two things:

- **Speed test:** how did 1.5x and 1.25x sound with the new stretcher, and were the switches and the rewind clean? The logs show the rewind and both speed changes landed.
- **Briefs ready for Codex:** PR #3 has its brief in `.local/review/04-playback/brief.md`. The spec has one in `.local/review/02-spec/brief.md`.
