Put it at the repo root: `assignment1-basics/writeup.md`.

- Your code lives in `cs336_basics/`, and the tests import from there. Notes inside that package can get mixed into the code you package up.
- At the root, it sits next to the handout and is easy to find when you convert it later (`pandoc writeup.md -o writeup.pdf`).
- If you start adding images such as loss curves, a `writeup/` folder holding `writeup.md` plus `figures/` keeps things tidy. Plots come later in the assignment, so a single file is fine for now.

Also, `data/` currently shows as untracked. Add it to `.gitignore` before you commit, because the TinyStories and OWT files are large.

I still couldn't render the PDF: the Read tool says `pdftoppm` is missing. This session probably started before you installed poppler and isn't picking up the new PATH. Restarting Claude Code should fix it if you want me to check the exact handout wording.
