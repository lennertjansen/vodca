All of your fixes are in PR #10 (https://github.com/someuser/pantry/pull/10). All unit and end-to-end tests pass, including new ones for each fix. I also checked the changes by hand in Chrome.

- **⌘↵ not saving:** I reproduced it. Clicking an empty spot in the recipe form, like a label, meant the form stopped noticing your keys, so both ⌘↵ and Esc did nothing. Both now work wherever you've clicked.
- **Save & next:** there's a new button for it, and the shortcut is ⌘⇧↵. It saves, opens an empty form with the cursor in the title field, and keeps the category, which helps when you're typing in a whole chapter.
- **Editing a recipe:** hover a row in the list and click ✎, or use ✎ in the "Cooked this week" panel. It opens the same form filled in with that recipe. Only the fields you change get saved, so a meal you moved to tomorrow stays put.
- **New lines in Method and Notes:** Notes is now a multi-line box like Method. In both, Enter adds a new line and ⌘↵ saves. The same goes for the Servings, Method and Notes cells in the list, where clicking away also saves. Minutes and Servings in the form still save on Enter.
- **Date cell in the table:** clicking it opens a calendar. Picking a date plans the meal, and clearing it removes the plan.
- **Notes spilling into Date:** long text like links now wraps inside the Notes column.
- **Dropdown padding:** the arrow now sits inside the box with proper spacing.
- **Narrow windows:** the Method column used to shrink to nothing. Now the table scrolls sideways instead.

Merge #10 and tell me, and I'll redeploy so the site picks it up.
