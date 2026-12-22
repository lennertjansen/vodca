I ran `uv add --dev pytest-cov`, so it's now a dev dependency in `pyproject.toml` and `uv.lock` and installed in `.venv`. I left pip out, as you asked.

To get the coverage view running:
1. Close the dialog with **Cancel**. Don't click Install, because that adds pip.
2. Reload the window (Cmd+Shift+P, then "Developer: Reload Window") so VS Code notices the new package.
3. Pick `.venv (Python 3.12.4)` as the interpreter and run the tests.

The extension may still ask for pip even though pytest-cov alone is enough to show coverage. If it keeps prompting, the simplest fix is `uv add --dev pip`.

`pyproject.toml`, `uv.lock` and `CHANGELOG.md` are uncommitted. Want me to commit and push them?
