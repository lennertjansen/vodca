I couldn't open the PDF here because rendering it needs `poppler`, which isn't installed. This answer comes from the standard CS336 Assignment 1 handout, so check it against the "What to submit" part of Section 1 in your copy.

The handout asks for two files on Gradescope:
- **`writeup.pdf`**: answers to all the written questions, typeset (LaTeX or similar), not handwritten.
- **`code.zip`**: all the code you wrote.

There's also a leaderboard submission, which goes in as a PR to the leaderboard repo.

So the final deliverable is a PDF, not a `.md` file in the repo. A practical setup:
- Write your answers as you go in a `writeup.md` or `writeup.tex` file in the repo. Keep it out of `code.zip` if you want a clean submission.
- At the end, convert it to PDF. For example, `pandoc writeup.md -o writeup.pdf` works if your Markdown has LaTeX math. Overleaf is another option if you prefer LaTeX.
- Label each answer with its problem name (e.g. `unicode1 (a)`) so graders can match them up. Gradescope also asks you to tag pages to problems.

For short questions like `chr(0)`, the handout asks for a one-sentence answer, so keep them short.

If you're not enrolled and are self-studying, nothing is formally required. A Markdown file in the repo is fine.

If you install `poppler` (`brew install poppler`), I can read the exact wording in your copy.
