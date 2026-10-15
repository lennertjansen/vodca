Codex has reviewed PR #2. PRs #3 and #4 still need a review.

| PR | Status | Codex brief |
|---|---|---|
| #2 daemon ingest | Reviewed, all findings fixed | Optional re-check, see below |
| #3 playback | Not reviewed | `.local/review/04-playback/brief.md` |
| #4 seek and speed | Not reviewed | `.local/review/05-transport/brief.md` |
| Spec | Not reviewed | `.local/review/02-spec/brief.md` |

For #2, I'd have Codex check the four fix commits before you merge, since some of them changed real behavior. Point it at `.local/review/03-daemon-ingest/` and ask it to confirm each accepted finding is resolved by commits `505e2d0..297cf30`. That's a short pass, not a full review.

Do #3 before #4, because #4 builds on #3. A finding in #3 could change #4.

The spec review matters less now, since most of it is already built. It's still worth doing before M3, so the hotkey and selected-text work builds on a checked foundation.
