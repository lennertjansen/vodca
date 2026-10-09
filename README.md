# VoDCA

Voice Daemon for Coding Agents. Reads coding agent replies aloud with ElevenLabs, and speaks any text I select, from any app.

Status: early. Nothing usable yet.

## Why

I like hearing a reply before I read it. Claude Desktop and Substack have a play button, my terminal and editor don't. This fills that gap for Claude Code, Codex, OpenCode and Cursor, whether they run in Ghostty, Zed or Cursor.

## Shape

- `vodcad`: a TypeScript daemon. Collects replies from agent hooks into a local inbox, renders markdown into something listenable, streams speech from ElevenLabs, owns playback state.
- `vodca`: the CLI. Hook entry point and remote control.
- `vodca-helper`: a small signed Swift process. Global hotkeys, selected text capture, audio output. Later a menu bar item and a floating player.

macOS only for now.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0.
