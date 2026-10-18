The changes from #10 are live. Reload http://localhost:4747 to get them. All 23 of your attempts are there.

Reinstalling hit an installer bug: it could restart the app before the old one had fully stopped, so the app didn't come back up. That's why the app went down briefly on the first rename install too. The fix waits for the old one to stop first; three reinstalls in a row worked with it.

That fix is PR #11 (https://github.com/someuser/habitlog/pull/11). It's already running on your machine, so after you merge it there's nothing to reinstall.
