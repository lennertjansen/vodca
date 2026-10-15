You can merge now. CI is green on all three, GitHub reports each one as cleanly mergeable, and the local install is rebuilt with `vodca doctor` all green.

Merge in this order:

1. PR #2 into main
2. PR #3 (its base switches to main once #2 is merged)
3. PR #4

Use **"Create a merge commit"** rather than squash for these three. Each branch already contains the one below it through merge commits. If you squash #2, then #3 and #4 would show #2's changes again and need manual rebasing. With merge commits, GitHub retargets each PR to main and its diff stays clean. Delete each branch after merging so the next PR retargets automatically.

If you'd rather squash, merge #2 and tell me, and I'll rebase #3 and then #4 onto main before you merge them.

Recheck status: Codex's 9 open items are all fixed with regression tests and pushed. PR #2 got the regenerated schema and its drift check. PRs #3 and #4 got the budget reservations, one request at a time, the corrected recovery anchor, play positions, the sink result schemas, the config warnings, and a `daemon stop` that only touches its own root. I haven't had Codex re-verify these nine. Run another pass if you want that before merging.

The hotkey branch is pushed and green too, with no PR yet. It's next once you've tried ⌃⌥⌘S in Ghostty and Zed.
