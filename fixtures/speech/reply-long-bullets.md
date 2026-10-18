All of your fixes are in PR #10 (https://github.com/someuser/habitlog/pull/10). All unit and end-to-end tests pass, including new ones for each fix. I also checked the changes by hand in Chrome.

- **⌘↵ not saving:** I reproduced it. Clicking an empty spot in the form, like a label, meant the form stopped noticing your keys, so both ⌘↵ and Esc did nothing. Both now work wherever you've clicked.
- **Save & next:** there's a new button for it, and the shortcut is ⌘⇧↵. It saves, opens an empty form with the cursor in the URL field, and keeps the date, which helps when you're filling in an older day.
- **Editing an entry:** hover a row in the Log and click ✎, or use ✎ in Today's "Logged today" list. It opens the same form filled in with that entry. Only the fields you change get saved, so a redo you pushed to tomorrow stays put.
- **New lines in Pattern and Notes:** Notes is now a multi-line box like Pattern. In both, Enter adds a new line and ⌘↵ saves. The same goes for the Cause, Pattern and Notes cells in the Log table, where clicking away also saves. Minutes and Cause in the form still save on Enter.
- **Redo cell in the table:** clicking it opens a calendar. Picking a date sets the redo, and clearing it removes the redo.
- **Notes spilling into Redo:** long text like links now wraps inside the Notes column.
- **Dropdown padding:** the arrow now sits inside the box with proper spacing.
- **Narrow windows:** the Pattern column used to shrink to nothing. Now the table scrolls sideways instead.

Merge #10 and tell me, and I'll reinstall it so the app picks it up.
