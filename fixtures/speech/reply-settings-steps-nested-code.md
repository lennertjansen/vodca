The widget is built, and only location access is missing. A prompt should have appeared. If not, grant it manually:

1. Open System Settings > Privacy & Security > Location Services.
2. Turn on **skycast-widget**. If it isn't listed, click +, press ⌘⇧G, and paste:
   ```
   /Users/me/code/skycast/widget/.build/release/skycast-widget
   ```

The widget notices the change within 5 seconds, no restart needed. Then try these shortcuts with the dashboard window focused:

| Try | Shortcut |
|---|---|
| Open the city search | ⌘K |
| Pin the current city | ⌘⇧P |
| Toggle Celsius and Fahrenheit | ⌃⌥⌘U |
| Previous or next day | ⌃⌥⌘← / ⌃⌥⌘→ |
| Zoom the radar in or out | ⌃⌥⌘↑ / ⌃⌥⌘↓ |
| Close the search | ⌘. |

Afterwards, check whether the pinned cities survive a reload. Then tell me what worked and what didn't, and I'll read the widget log for the lookup time per city.
