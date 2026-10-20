# VoDCA

Voice Daemon for Coding Agents. Reads coding agent replies aloud with ElevenLabs, and speaks any selected text.

## Why

Sometimes I like to listen to a reply before reading it to get the big picture, like you can in Claude Desktop. This gives that same functionality to Claude Code, Codex, OpenCode and Cursor, whether you run in Ghostty, Zed, or Cursor.

## Components

- `vodcad`: a TypeScript daemon. Collects replies from agent hooks into a local inbox, renders markdown into something listenable, streams speech from ElevenLabs, owns playback state.
- `vodca`: the CLI. Hook entry point and remote control.
- `vodca-helper`: a small signed Swift process. Global hotkeys, selected text capture, audio output. Later a menu bar item and a floating player.

macOS only for now.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0.
