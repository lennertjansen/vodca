#6 and #7 are live: I pulled main, restarted the server, and the dashboard is running on :5173 again.

**Install as app:** in your screenshot it's **"Install Skycast..."**, under Cast, save and share. That's the one. Chrome names it after the site, so my old instructions had the wrong label.

**Storm alerts:** alert-sender was missing from Settings because running it from the terminal never registers it with macOS. I launched it once the normal way and it's registered now, but switched off.
1. Open System Settings > Notifications. **alert-sender** should now be in the list (reopen Settings if it isn't).
2. Turn on Allow notifications.
3. Test it with `! alert-sender -message test`.

Until you turn it on, the 6:00 forecast still shows up as a plain notification, under Script Editor in that list, but clicking it won't open the dashboard.

**PR #8:** the setup script now does this registration step automatically, and the README has the correct Chrome menu label. Nothing changes for your current setup.
