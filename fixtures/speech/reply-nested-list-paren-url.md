I renamed the code and the GitHub repo. Two steps are still pending.

- **PR #9** (https://github.com/someuser/shrink/pull/9) changes the tool's name to "Shrink" and switches internal names to lowercase `shrink`. When the installer next runs, it:
  - removes the old command (`imgsmall`),
  - moves your presets and cache to the new location.

  Unit tests (23) and golden image tests (6) pass.
- **GitHub repo** is renamed to `someuser/shrink`, and the local repo's remote points at the new URL. Old URLs redirect.
- **Local folder** is still `~/code/imgsmall`. The watch script runs straight from that folder, so renaming it before #9 is merged would stop the thumbnails from updating. Once you merge #9, I'll rename the folder to `~/code/shrink` and re-run the installer from there. That last step moves your presets.

After that, the help text will say "Shrink 2.0". This terminal's working directory is the old folder path, so open a new terminal in `~/code/shrink` after the move.

Merge #9 and tell me when it's done.
