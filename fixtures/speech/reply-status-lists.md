The site is built and tested across PRs #1-6. #1-3 are merged, and #4-6 are open for you to merge. It isn't deployed yet, and your recipes aren't imported yet, because both should run from `main` after the merges.

**What's done:**
- **#4 Planner:** this week and next week, time spent cooking, a 12-month heatmap of what you cooked, and a month grid showing each day's meals and which leftovers are due when.
- **#5 Auto-start and 18:30 reminder:** `npm run install-service` keeps the server running at http://localhost:3000 from login. At 18:30 (or when the Mac wakes, if it was asleep) a notification lists tonight's meal plus what to defrost. Clicking it opens the site.
- **#6 Import:** reads the spreadsheet export. I tested it against a copy of your sheet rebuilt from the screenshot. All 19 rows matched their recipes, including the renamed slug for Slow Roast Tomatoes (→ 238).

**How the earlier pieces behave in use:**
- **Adding:** press `N`, or just paste or drop a recipe/blog URL anywhere on the site. Title, servings, time and tags fill in. You pick the category, rating and leftover days, then `⌘↵` saves.
- **Leftovers:** cooking the same recipe again clears its pending leftovers. Two links to the same recipe count as one recipe.
- **Tests:** 22 unit tests and 6 browser tests pass. The browser tests use two real recipe pages.

**Things to know:**
- **Merge conflict:** #5 and #6 both edit the scripts list in `package.json`, so the second one you merge may conflict. Tell me and I'll rebase it.
- **Photo import is untested live:** there's no API key on this machine, so that path is switched off. Import works from URLs alone. To turn it on, put `IMAGE_API_KEY` in `.env`. It uses `vision-large-2-1` and has no fallback model if the service rejects a photo.
- **Import uses the site's difficulty:** "Lemon Drizzle Cake" comes in as Easy, not the Medium (37.5%) you recorded in the sheet. You can edit it in the list.
- **Undated rows:** Fish Pie and Lentil Soup get the date of the row above them (5 Oct), so they'll show as overdue.
- **Auto-merge was blocked:** branch protection wouldn't let me merge PRs, so you'll need to merge each one.

**After you merge #4-6:**
1. Export the sheet (File > Download > .xlsx) to `data/recipes.xlsx`.
2. Tell me and I'll run `npm run install-service` and `npm run import`, or run them yourself.
3. Open http://localhost:3000 in Chrome, then ⋮ > Cast, save and share > Install page as app. That gives it its own window and Dock icon.

The README update covering the import command will come in a small follow-up PR once these are merged.
