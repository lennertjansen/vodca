The dashboard is set up and running at http://localhost:5173 with your 19 saved cities. It starts automatically at login.

**The 6:00 forecast isn't working yet.** macOS blocks notifications from `alert-sender`, the small program the forecast uses so that clicking a notification opens the dashboard. The script currently crashes when that happens. PR #7 makes it fall back to a plain notification you can't click; I tested the fallback and it fired.

**What you need to do:**
1. **Merge #6** (city import). I resolved the conflict and it's mergeable now, with all tests passing. Your cities are already imported, so this only adds the script to `main`.
2. **Merge #7** (notification fallback), so tomorrow's 6:00 run can't crash. Then tell me or run `npm run install-service` to pick it up.
3. **Allow notifications for alert-sender** in System Settings > Notifications > alert-sender. Once allowed, clicking the notification opens the dashboard. Check it with `! alert-sender -message test`.
4. **Install the dashboard in Chrome:** open http://localhost:5173, then ⋮ > Cast, save and share > Install page as app. That gives it its own window and Dock icon.

Today you have 4 alerts active: wind in Bergen, rain in Porto, frost in Calgary and heat in Seville. The rain chance for your home city shows 80% and updates once the next forecast arrives.

If I keep working in this repo, I'll do it in a separate copy of it (a git worktree). The server and the 6:00 job run straight from this folder, so switching branches here would change the live dashboard.
