All 8 problems on PR #5 are fixed, with a regression test for each. CI is green and your dev server is restarted with `npm run health` all green.

- **Upload safety (the serious one):** a dropped file now only counts as confirmed if you pressed Cmd+Return after dropping it, and the tab kept focus. If you drop something while an import is running, it isn't written and isn't discarded.
- **One import at a time:** a second ⌘↵ during a running import is ignored until it finishes.
- **⌘Z after an import:** it now removes only the last batch. The previous batch's row count is also saved before anything replaces it.
- **Quick zoom clicks:** each click is read and applied as one operation, so three fast clicks land on 1.4.
- **Progress bar:** an older fade can no longer hide a newer import.
- **Settings reload:** the delimiter and date format now reload with the settings, not only when the page reloads.
- **Docs and cleanup:** the README now has the shortcut table, the upload rules with their tests, and the settings keys. The unused mapping fields are removed.

**Also fixed:** CI caught a timing flake in an older browser test, which ran `csvport import` before the server had picked up the sample file. The test now waits for it.

PR #5 can be merged. Use "Create a merge commit" or squash, either works now that it's a single branch on main. If you want to double-check the fixes first, the notes are in `docs/notes/` with one section per problem.

After the merge, next up is the export side: better handling for quoted fields, dates, file paths and column names, plus duplicate detection.
