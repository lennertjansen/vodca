There's nothing to start: the server is already running in the background and starts again on its own after every login. Just open **http://localhost:4747** in Chrome.

To get a proper app with its own window and Dock icon:
1. Open http://localhost:4747 in Chrome.
2. ⋮ > Cast, save and share > **Install habit-tracker...**
3. Optional: right-click its Dock icon > Options > Keep in Dock.

After that you can open it from the Dock, Spotlight ("habit-tracker"), or by clicking the 7:00 notification. Right now clicking the notification opens a browser tab, because the app isn't installed yet.

I've pulled #8 onto main. That change only affects fresh installs, so there's nothing to reinstall.
