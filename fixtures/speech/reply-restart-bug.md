The changes from #10 are live. Reload http://localhost:8080 to get them. All 23 of your links are there.

Redeploying hit a startup bug: the script could start the new server before the old one had fully stopped, so the port was still taken and the server didn't come back up. That's why the site went down briefly on the first deploy too. The fix waits for the old one to stop first; three deploys in a row worked with it.

That fix is PR #11 (https://github.com/someuser/shortlinks/pull/11). It's already running on your machine, so after you merge it there's nothing to redeploy.
