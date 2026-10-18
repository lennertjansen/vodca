I created `writeup.md` at the repo root. It isn't committed yet.

- **What's in it:** a section for each of the 21 problems that asks for a written answer, grouped by handout section, with (a)/(b)/... slots. Each slot has an HTML comment saying what kind of answer is expected (one sentence, an expression, a learning curve, etc.). The comments don't show up when you convert to PDF.
- **What's left out:** problems graded only by tests (`linear`, `rope`, `adamw`, etc.). Those don't need writeup entries.
- **Header:** the title and author block at the top lets `pandoc writeup.md -o writeup.pdf` produce a proper title.
- **Plots:** Section 7 needs learning curves, so add a `figures/` folder when you get there and embed them with `![](figures/lr_sweep.png)`.

I got the problem list by extracting the PDF text with `pypdf`. Poppler isn't actually installed (`brew list poppler` finds nothing), so the earlier install may have failed.

**On notebooks:** using `play.ipynb` is fine and common in research engineering, as long as you keep it in its role:
- **Good for:** poking at behaviour (`chr(0)`, UTF-8 edge cases), checking shapes on toy inputs, looking at a trained tokenizer's vocab, plotting.
- **The risks:** hidden state from cells run out of order, and implementation code that never leaves the notebook. Results that depend on hidden state aren't reproducible.
- **A workable split:**
  - Real implementations go in `cs336_basics/`, and the tests are the measure of correctness.
  - The notebook imports from `cs336_basics` and only explores. Put `%load_ext autoreload` and `%autoreload 2` at the top so your edits to the package show up without restarting the kernel.
  - Anything that produces a number for the writeup (timings, compression ratios, training runs) should end up as a script you can re-run from scratch.
  - Restart the kernel and "Run All" now and then to catch hidden-state bugs.

The handout's experiment logging requirement (`experiment_log`) points the same way: runs should come from scripts and logs, not notebook cells.
