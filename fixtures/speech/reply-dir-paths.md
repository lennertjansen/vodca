Put it at the repo root: `csvport/CHANGELOG.md`.

- Your code lives in `csvport_core/`, and the tests import from there. Notes inside that package can get mixed into the code you publish.
- At the root, it sits next to the README and is easy to find when you convert it later (`pandoc CHANGELOG.md -o changelog.pdf`).
- If you start adding screenshots such as before and after tables, a `docs/` folder holding `CHANGELOG.md` plus `images/` keeps things tidy. Screenshots come later, so a single file is fine for now.

Also, `samples/` currently shows as untracked. Add it to `.gitignore` before you commit, because the customer and orders exports are large.

I still couldn't open the spreadsheet: the converter says `libreoffice` is missing. This terminal probably started before you installed it and isn't picking up the new PATH. Opening a new terminal should fix it if you want me to check the exact column names.
