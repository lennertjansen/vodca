The app is built and tested across PRs #1-6. #1-3 are merged, and #4-6 are open for you to merge. It isn't installed on your Mac yet, and your sheet isn't imported yet, because both should run from `main` after the merges.

**What's done:**
- **#4 Calendar:** current and longest streak, time practiced, a 12-month activity heatmap, and a month grid showing what you did each day and which redos are due when.
- **#5 Auto-start and 7:00 reminder:** `npm run install-agent` keeps the server running at http://localhost:4747 from login. At 7:00 (or when the Mac wakes, if it was asleep) a notification lists the redos due today plus your streak. Clicking it opens the app.
- **#6 Import:** reads the sheet export. I tested it against a copy of your sheet rebuilt from the screenshot. All 19 rows matched their real LeetCode problems, including the renamed NeetCode slug for Products of Array Except Self (→ 238).

**How the earlier pieces behave in use:**
- **Logging:** press `N`, or just paste or drop a LeetCode/NeetCode URL anywhere in the app. Title, number, difficulty and topics fill in. You pick minutes, result and redo days, then `⌘↵` saves.
- **Redos:** logging the same problem again clears its pending redo. LeetCode and NeetCode links to the same problem count as one problem.
- **Tests:** 22 unit tests and 6 browser tests pass. The browser tests use the real LeetCode and NeetCode sites.

**Things to know:**
- **Merge conflict:** #5 and #6 both edit the scripts list in `package.json`, so the second one you merge may conflict. Tell me and I'll rebase it.
- **Screenshot reading is untested live:** there's no API key on this machine, so that path is switched off. Prefill works from URLs alone. To turn it on, put `ANTHROPIC_API_KEY` in `.env`. It uses `claude-opus-5-5` and has no fallback model if Claude refuses a request.
- **Import uses LeetCode's difficulty:** "Design Hash Table" comes in as Easy, not the Medium (37.5%) you recorded from NeetCode. You can edit it in the Log.
- **Undated rows:** LRU Cache and Reverse LinkedList get the date of the row above them (5 Oct), so they'll show as overdue redos.
- **Self-merge was blocked:** auto mode wouldn't let me merge PRs, so you'll need to merge each one.

**After you merge #4-6:**
1. Export the sheet (File > Download > .xlsx) to `data/tracker.xlsx`.
2. Tell me and I'll run `npm run install-agent` and `npm run import`, or run them yourself.
3. Open http://localhost:4747 in Chrome, then ⋮ > Cast, save and share > Install page as app. That gives it its own window and Dock icon.

The README update covering the import command will come in a small follow-up PR once these are merged.
