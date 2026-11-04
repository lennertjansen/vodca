# 🍸 VoDCA

Voice Daemon for Coding Agents. It reads coding agent replies aloud and speaks any text you select.

Sometimes I want to listen to a reply before I read it, to get the big picture first, like I can in Claude Desktop. VoDCA gives me that for Claude Code, Codex, Cursor and OpenCode, whether they run in Ghostty, Zed or Cursor.

## What it does

- **Captures every reply** from your agents into a local inbox, silently. Nothing is spoken or sent anywhere until you ask.
- **Plays on a hotkey**: the latest reply, from where you left off, or any reply from the inbox.
- **Speaks the selection** in any app, including part of an agent reply in Zed's panel, a terminal, or a browser.
- **Real transport**: pause, back, forward, speed 1x to 2x with natural pitch, click a paragraph to play from there.
- **Floating player** with the spoken sentence and word highlighted, a menu bar item, Now Playing and media keys.
- **Speech, not markdown read aloud**: code blocks skipped, tables summarised, links and paths shortened, identifiers split into words, key chords spoken as keys, and API keys in recognized formats replaced before anything is sent.
- **Optional auto-play** per agent, queued behind whatever is playing, never interrupting it.

## Install

macOS 14 or later and an [ElevenLabs](https://elevenlabs.io) API key.

```sh
brew install --cask lennertjansen/vodca/vodca
vodca setup
```

`vodca setup` stores the key in your login Keychain, starts the daemon and the app at login, installs a hook for each agent it finds, and asks for Accessibility (needed only to read selected text). It ends with `vodca doctor`. Codex runs new hooks only after you trust them once: open Codex and review the hook under `/hooks`.

## Use

| Hotkey | Does |
|---|---|
| ⌃⌥⌘P | play or pause: resumes what you paused, else the latest reply |
| ⌃⌥⌘R | read the latest reply from the start |
| ⌃⌥⌘S | speak the selected text |
| ⌃⌥⌘← / → | back / forward 10 s |
| ⌃⌥⌘↑ / ↓ | faster / slower |
| ⌃⌥⌘. | stop |

Everything is on the CLI too:

```sh
vodca read                 # latest reply from the start
vodca play [id]            # latest or any inbox item
vodca pause | resume | toggle | stop
vodca seek -10             # or +10, or seg:3
vodca rate 1.25
vodca say "any text"       # or pipe it in; --raw skips speech rules
vodca inbox                # newest replies
vodca status
vodca hooks status         # which agents are hooked up
vodca doctor
vodca restart              # restart the daemon and app now (after an upgrade they do it themselves once idle)
```

## Configure

`~/.config/vodca/config.toml`, all optional. `vodca daemon restart` or `SIGHUP` applies changes.

```toml
[tts]
model = "eleven_v4_turbo"     # Flash models get numbers spelled out
voice = "SAz9YHcvj6GT2YYXdXww"

[playback]
rate_steps = [1.0, 1.1, 1.25, 1.4]
skip_seconds = 10

[speech]
code_blocks = "skip"          # skip | announce | read
redact = true

[capture]
auto_play = false             # play replies as they arrive, never interrupting
chime = false                 # a short sound when one arrives

[capture.sources.cursor]      # per agent: enabled, auto_play, chime
auto_play = true

[limits]
daily_char_budget = 0         # 0 = no limit
max_queue = 10

[player]
show = "auto"                 # auto: appears while playing; manual: from the menu bar

[hotkeys]
speak_selection = "ctrl+alt+cmd+s"   # "" disables a chord
```

## Supported agents

| Agent | How replies are captured |
|---|---|
| Claude Code (terminal, Zed agent panel) | Stop hook in `~/.claude/settings.json` |
| Codex | Stop hook in `~/.codex/hooks.json` |
| Cursor (agent chat) | `afterAgentResponse` hook in `~/.cursor/hooks.json` |
| OpenCode 2 | a plugin in `~/.config/opencode/plugins/` |

Hooks never block or slow an agent: they write the reply to a spool file and exit 0 with no output, in about 10 ms. `vodca hooks uninstall <agent>` or `vodca uninstall` restores each config exactly as it was.

## How it works

- `vodca` is a TypeScript daemon and CLI, compiled to a single binary with Bun. The daemon owns the inbox, renders replies into speech, streams audio from ElevenLabs, and keeps playback state.
- `VoDCA.app` is a small signed Swift app: global hotkeys, selection capture, the menu bar item and player, and audio output with pitch-preserving time stretching (Signalsmith Stretch). It holds the Accessibility grant, so the daemon never needs a permission.
- They talk JSON-RPC over a Unix socket in your home directory. Nothing listens on the network.
- A reply is split into sentence-aligned segments of a few hundred characters and synthesized as it plays, one segment ahead. Stopping early pays for at most the segment playing and the one after it. Audio is cached, so playing the same text again with the same voice and model costs nothing while it is still in the cache.

## Numbers

Measured on my M4 Pro MacBook with `eleven_v4_turbo`, 16 real requests so far:

- Time from request to first audio byte: median 371 ms, p90 1.1 s. Playback starts after 80 ms of buffered audio.
- Hook overhead in the agent: about 10 ms per reply.
- Cost: ElevenLabs bills per character sent. At the `eleven_v4_turbo` list price of $40 per million characters, a 1,000-character reply costs about 4 cents. Code blocks are skipped by default. The one-segment lookahead is billed even if you stop before it plays; replays from the cache are free.

## Privacy

Reply text stays on your machine until it is played: by you, or by auto-play if you turned it on. Then the text being spoken, the next segment and a little context go to ElevenLabs. Credentials in recognized formats are redacted first; detection is pattern based, so it cannot catch every secret. Details in [PRIVACY.md](PRIVACY.md).

## Uninstall

Take the hooks out of your agents before removing the app; `brew upgrade` keeps everything in place.

```sh
vodca uninstall            # hooks out, configs restored, launch agents removed
vodca uninstall --purge    # also inbox, cache, logs, config and the Keychain key
brew uninstall --cask vodca
```

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0.
