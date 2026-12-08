You can merge now. CI is green on all three, GitHub reports each one as cleanly mergeable, and the local build is fresh with `npm run health` all green.

Merge in this order:

1. PR #2 into main
2. PR #3 (its base switches to main once #2 is merged)
3. PR #4

Use **"Create a merge commit"** rather than squash for these three. Each branch already contains the one below it through merge commits. If you squash #2, then #3 and #4 would show #2's changes again and need manual rebasing. With merge commits, GitHub retargets each PR to main and its diff stays clean. Delete each branch after merging so the next PR retargets automatically.

If you'd rather squash, merge #2 and tell me, and I'll rebase #3 and then #4 onto main before you merge them.

Follow-up status: the 9 open items from your list are all fixed with regression tests and pushed. PR #2 got the regenerated API schema and its drift check. PRs #3 and #4 got the rate limits, one write at a time, the corrected redirect cache, click timestamps, the stats response types, the config warnings, and a `server stop` that only touches its own port. I haven't run the load test against these nine. Run it once more if you want that before merging.

The custom domains branch is pushed and green too, with no PR yet. It's next once you've tried ⌘K in Chrome and Safari.
