All three changes are built, tested and running on your dev server. `npm run health` shows the new shortcut registered.

**What changed:**
- **⌘K (search)** never clears what you typed. It opens or closes the city search, results included. With nothing typed, it shows your recent cities from where you left off, and pinned cities no longer count as "recent".
- **⌘⇧K (new: search everywhere)** replaces the open panel and searches cities, alerts and saved views from one box. `skycast search` does the same from the terminal.
- **⌘R refreshes faster.** The request now fires the moment you release the keys instead of waiting for the animation, and the chart redraws after 80 ms instead of 200 ms. That should save roughly 150 to 250 ms.
- **Zoom badge:** ⌘↑ and ⌘↓ flash the new zoom level, for example "1.25x", in a small badge near the bottom of the map for under a second. It never takes focus. A cleaner version can come with the new map layer.

All suites pass: unit, 30 browser and 11 API tests.

Please run one more quick round:
1. Is ⌘R noticeably snappier?
2. Open the search with ⌘K, type a city, and close it with ⌘K.
3. Close everything with ⌘., then press ⌘K: it should show your recent cities.
4. Press ⌘⇧K while the search is open.
5. Press ⌘↑ a few times: is the badge fine or too much?

If that's all good, I'll open the PR and write up the release notes.
