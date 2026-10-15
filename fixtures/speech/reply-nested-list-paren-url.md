I renamed the code and the GitHub repo. Two steps are still pending.

- **PR #9** (https://github.com/someuser/habitlog/pull/9) changes the app name to "HabitLog" and switches internal names to lowercase `habitlog`. When the installer next runs, it:
  - removes the old background services (launchd agents),
  - moves your database and logs to the new location.

  Unit tests (23) and browser tests (6) pass.
- **GitHub repo** is renamed to `someuser/habitlog`, and the local repo's remote points at the new URL. Old URLs redirect.
- **Local folder** is still `~/code/habit-tracker`. The background services run straight from that folder, so renaming it before #9 is merged would take the app down. Once you merge #9, I'll rename the folder to `~/code/habitlog` and re-run the installer from there. That last step moves your data.

After that, Chrome's install menu will say "Install HabitLog...". This session's working directory is the old folder path, so start a new Claude session in `~/code/habitlog` after the move.

Merge #9 and tell me when it's done.
