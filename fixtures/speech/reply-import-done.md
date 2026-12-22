All 19 rows from your spreadsheet are now in the app's database at `~/Library/Application Support/pantry/db.sqlite`. They resolved to the right recipes, except Lemon Drizzle Cake, which is a hand-written entry and keeps your Medium difficulty (37.5%).

The first time you open This Week, 4 meals will be due:
- Roast Chicken with Leeks and Mushroom Risotto, overdue since 29 Sep
- Fish Pie and Lentil Soup, overdue since 7 Oct (their dates were guessed from the row above)

Tomato Tart and Chili - Slow Cooker come due tomorrow (14 Oct).

You can't open the app yet. The installer is in PR #5, still open. I don't want to run it from a feature branch, because the background server runs straight from the repo folder and would change whenever I switch branches.

**Next:** merge #4, #5 and #6 and tell me. If #6 conflicts on `package.json`, I'll rebase it. Then I'll run `npm run install-service`. After that, open http://localhost:3000 in Chrome and use ⋮ > Cast, save and share > Install page as app to give it its own window and Dock icon.
