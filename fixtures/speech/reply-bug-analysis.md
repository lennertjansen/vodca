I can reproduce all 8 of the problems you listed on PR #5.

**The serious one:** with no file chosen, ⌘↵ submits an import that contains nothing. If you dropped a file yourself during the next 400 ms, the importer took that for the confirmed upload. It then wrote your rows, which sends them to the shared database, and wiped the preview by restoring the old one. My fix uses a signal the empty submit can't fake: the browser's record of real file drops and clicks. If you drop anything, or the tab loses focus, after the empty Cmd+Return, the upload is treated as unconfirmed, so nothing is written and nothing is restored.

**The rest are smaller:**
- **⌘Z after an import:** it removed every row instead of only the last batch.
- **Two ⌘↵ presses in quick succession:** they could swap each other's files.
- **Fast zoom clicks:** they could skip a step, so three clicks landed on 1.25 instead of 1.4.
- **Progress bar:** a fading bar could hide the next import you started.
- **Column cleanup:** some unused mapping data gets removed.
- **Docs:** the README gets the new shortcuts. On a settings change the preview will also pick up the delimiter, which it currently does only on reload.

The full write-up, one section per problem with my proposed fix:

```
docs/notes/import-shortcuts.md
```

Edit that file, or tell me "fix all", and I'll do them with a failing test first for each.
