Hotkeys are registered, and only Accessibility is missing. A prompt should have appeared. If not, grant it manually:

1. Open System Settings > Privacy & Security > Accessibility.
2. Turn on **vodca-helper**. If it isn't listed, click +, press ⌘⇧G, and paste:
   ```
   /Users/me/code/vodca/helper/.build/release/vodca-helper
   ```

The helper notices the grant within 3 seconds, no restart needed. Then try these, with Wispr Flow running if you normally have it on:

| Try | Chord |
|---|---|
| Select a paragraph in Ghostty, speak it | ⌃⌥⌘S |
| Select part of a reply in Zed's agent panel, speak it | ⌃⌥⌘S |
| Pause and resume | ⌃⌥⌘P |
| Back or forward 10 s | ⌃⌥⌘← / ⌃⌥⌘→ |
| Faster or slower | ⌃⌥⌘↑ / ⌃⌥⌘↓ |
| Stop | ⌃⌥⌘. |

Afterwards, check whether your clipboard still holds what you had copied before. Then tell me what worked and what didn't, and I'll read the helper log for capture method and latency per app.
