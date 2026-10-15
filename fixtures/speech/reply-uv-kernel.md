I ran `uv add --dev ipykernel`, so it's now a dev dependency in `pyproject.toml` and `uv.lock` and installed in `.venv`. I left pip out, as you asked.

To get the notebook running:
1. Close the dialog with **Cancel**. Don't click Install, because that adds pip.
2. Reload the window (Cmd+Shift+P, then "Developer: Reload Window") so VS Code notices the new package.
3. Pick `.venv (Python 3.13.14)` as the kernel and run a cell.

The extension may still ask for pip even though ipykernel alone is enough to run cells. If it keeps prompting, the simplest fix is `uv add --dev pip`.

`pyproject.toml`, `uv.lock` and `writeup.md` are uncommitted. Want me to commit and push them?
