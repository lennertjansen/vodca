The sample images now live in their own folder, so regenerating the golden files won't overwrite them. Pushed to `origin/main` as `4e1b9c7`.

- **`testdata/golden_800x600.png`** is the reference output. Compare against this one from now on.
- **`testdata/source_4000x3000.jpg`** is back to the untouched original, so `shrink --regenerate` will rebuild every size from it cleanly.

The only differences between your branch and main now are the `.gitignore` change and the new golden file.

If your image viewer still has the old file open, close it and reopen the golden one. Otherwise you may end up comparing against a stale copy.
