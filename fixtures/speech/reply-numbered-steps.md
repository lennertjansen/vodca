The app is installed and running at http://localhost:4747 with your 19 imported attempts. It starts automatically at login.

**The 7:00 reminder isn't working yet.** macOS blocks notifications from `terminal-notifier`, the helper the reminder uses so that clicking a notification opens the app. The script currently crashes when that happens. PR #7 makes it fall back to a plain notification you can't click; I tested the fallback and it fired.

**What you need to do:**
1. **Merge #6** (spreadsheet import). I resolved the conflict and it's mergeable now, with all tests passing. Your data is already imported, so this only adds the script to `main`.
2. **Merge #7** (notification fallback), so tomorrow's 7:00 run can't crash. Then tell me or run `npm run install-agent` to pick it up.
3. **Allow notifications for terminal-notifier** in System Settings > Notifications > terminal-notifier. Once allowed, clicking the notification opens the app. Check it with `! terminal-notifier -message test`.
4. **Install the app in Chrome:** open http://localhost:4747, then ⋮ > Cast, save and share > Install page as app. That gives it its own window and Dock icon.

Today you have 4 redos due: Process Tasks Using Servers, Diameter of Binary Tree, LRU Cache and Reverse Linked List. Your streak shows 1 day and goes up once you log something today.

If I keep working in this repo, I'll do it in a separate copy of it (a git worktree). The server and the 7:00 job run straight from this folder, so switching branches here would change the live app.
