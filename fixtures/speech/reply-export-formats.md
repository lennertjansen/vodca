I couldn't open the cookbook PDF here because rendering it needs `poppler`, which isn't installed. This answer comes from the print shop's standard upload guide, so check it against the "File requirements" part of page 2 in your copy.

The print shop asks for two files:
- **`cookbook.pdf`**: all the recipes, typeset (A5 or similar), not screenshots.
- **`cover.zip`**: the cover artwork and fonts.

There's also an optional proof copy, which is ordered through a form on their site.

So the final deliverable is a PDF, not a `.md` file in the repo. A practical setup:
- Keep writing recipes as you go in a `recipes.md` or `recipes.tex` file in the repo. Keep it out of `cover.zip` if you want a clean upload.
- At the end, convert it to PDF. For example, `pandoc recipes.md -o cookbook.pdf` works if your Markdown has plain tables. A desktop publishing app is another option if you prefer a visual layout.
- Label each recipe with its category and number (e.g. `soups (3)`) so the index can match them up. The upload form also asks you to mark which pages are in color.

For short helpers like `scale(2)`, the site only needs a one-line description, so keep them short.

If you're only printing a copy for yourself, nothing is formally required. A Markdown file in the repo is fine.

If you install `poppler` (`brew install poppler`), I can read the exact wording in your copy.
