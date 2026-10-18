All 19 rows from your sheet are now in the app's database at `~/Library/Application Support/habit-tracker/db.sqlite`. They resolved to the right LeetCode problems, except Design Hash Table, which is a NeetCode-only problem and keeps your Medium (37.5%).

The first time you open Today, 4 redos will be due:
- Process Tasks Using Servers and Diameter of Binary Tree, overdue since 29 Sep
- LRU Cache and Reverse Linked List, overdue since 7 Oct (their dates were guessed from the row above)

Find Pivot Index and Range Sum Query - Immutable come due tomorrow (14 Oct).

You can't open the app yet. The installer is in PR #5, still open. I don't want to run it from a feature branch, because the background server runs straight from the repo folder and would change whenever I switch branches.

**Next:** merge #4, #5 and #6 and tell me. If #6 conflicts on `package.json`, I'll rebase it. Then I'll run `npm run install-agent`. After that, open http://localhost:4747 in Chrome and use ⋮ > Cast, save and share > Install page as app to give it its own window and Dock icon.
