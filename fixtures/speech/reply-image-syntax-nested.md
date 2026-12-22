I created `GUIDE.md` at the repo root. It isn't committed yet.

- **What's in it:** a section for each of the 21 flags that changes the output, grouped by stage, with (a)/(b)/... examples. Each example has an HTML comment saying what kind of image to use (a photo, a logo, a screenshot, etc.). The comments don't show up when you convert to PDF.
- **What's left out:** flags that only affect logging (`verbose`, `quiet`, `trace`, etc.). Those don't need guide entries.
- **Header:** the title and version block at the top lets `pandoc GUIDE.md -o guide.pdf` produce a proper title.
- **Pictures:** Section 7 needs before and after images, so add an `images/` folder when you get there and embed them with `![](images/crop_before.png)`.

I got the flag list by parsing the help output with `argparse`. ImageMagick isn't actually installed (`brew list imagemagick` finds nothing), so the earlier install may have failed.

**On the playground notebook:** using `try.ipynb` is fine and common for image work, as long as you keep it in its role:
- **Good for:** poking at behaviour (`resize(0)`, odd aspect ratios), checking sizes on tiny inputs, looking at a preset's output, plotting histograms.
- **The risks:** hidden state from cells run out of order, and real code that never leaves the notebook. Results that depend on hidden state aren't reproducible.
- **A workable split:**
  - Real implementations go in `shrink_core/`, and the tests are the measure of correctness.
  - The notebook imports from `shrink_core` and only explores. Put `%load_ext autoreload` and `%autoreload 2` at the top so your edits to the package show up without restarting the kernel.
  - Anything that produces a number for the guide (timings, compression ratios, batch runs) should end up as a script you can re-run from scratch.
  - Restart the kernel and "Run All" now and then to catch hidden-state bugs.

The guide's benchmark section (`bench_log`) points the same way: numbers should come from scripts and logs, not notebook cells.
