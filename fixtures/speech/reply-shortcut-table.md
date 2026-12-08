PRs #2, #3 and #4 are all on main, which finishes the keyboard work for the dashboard. Every open issue from the list is closed: the original 12, plus the 3 you added on Friday, each with a test.

- **Main**: my local copy is up to date and the merged branches are deleted.
- **Radar branch**: it now includes main and is pushed. All suites pass on top of main: unit, 28 browser and 9 API tests.
- **Your machine**: the dev server is already running this code, and `npm run health` is all green.
- **Experiment branches**: the three `experiment/...` branches are still on GitHub in case you want to compare the chart libraries. Delete them whenever you like.

The only open item is trying the shortcuts yourself. With the dashboard focused, press:

| Shortcut | What it should do |
|---|---|
| ⌃⌥⌘F | open the forecast for the selected city, then the hourly view |
| ⌃⌥⌘M | anywhere: show or hide the map |
| ⌃⌥⌘← / ⌃⌥⌘→ | back or forward 1 day |
| ⌃⌥⌘↑ / ⌃⌥⌘↓ | zoom in or out |

Also check that the units you'd picked before are still set. Tell me what worked, and I'll open the PR for the radar layer.
