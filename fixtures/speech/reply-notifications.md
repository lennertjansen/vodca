#6 and #7 are live: I pulled main, re-ran the installer, and the app is running on :4747 again.

**Install as app:** in your screenshot it's **"Install habit-tracker..."**, under Cast, save and share. That's the one. Chrome names it after the app, so my old instructions had the wrong label.

**Notifications:** terminal-notifier was missing from Settings because running it from the terminal never registers it with macOS. I launched it once the normal way and it's registered now, but switched off.
1. Open System Settings > Notifications. **terminal-notifier** should now be in the list (reopen Settings if it isn't).
2. Turn on Allow notifications.
3. Test it with `! terminal-notifier -message test`.

Until you turn it on, the 7:00 reminder still shows up as a plain notification, under Script Editor in that list, but clicking it won't open the app.

**PR #8:** the installer now does this registration step automatically, and the README has the correct Chrome menu label. Nothing changes for your current setup.
