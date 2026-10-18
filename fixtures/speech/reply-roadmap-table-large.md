Next is closing out M3. After that, the roadmap runs M4 through M8 in order.

| Step | Status | What it covers |
|---|---|---|
| M1 Skeleton | done | Claude Code hook, daemon, helper, playback |
| M2 Transport | done | Seek, rewind, speed, cache, usage, error recovery |
| **M3 Hotkeys + selection** | **built, untested by you** | Global hotkeys, speak selected text in any app |
| M4 Rendering | next | Better speech rendering: code blocks, tables, paths, identifiers, secret redaction, per-model profiles, 40+ golden fixtures from real replies |
| M5 Capture breadth | | First point where Codex, Cursor and OpenCode get wired in, plus install, uninstall and doctor per agent |
| M6 Inbox + policy | | Opt-in auto-play and chime, per-source rules, rate and spend caps |
| M7 Player | | The helper becomes VoDCA.app, with a menu bar item, a floating mini-player with transcript highlighting and scrubbing, and Now Playing plus media keys |
| M8 Release | | Notarization, Homebrew cask, README with measured latency and cost, demo, repo public, ElevenLabs showcase submission |

To close M3, I need your hands-on hotkey test: ⌃⌥⌘S in Ghostty and in Zed's agent panel, plus the playback chords. Then I open the PR, Codex reviews it, and you rule on the findings. Your test also settles the default chords, which have been pinned until now.

Two decisions are still pinned for later:
- **M7 player UI:** SwiftUI, or a web view with a TypeScript UI. Decide after M3.
- **Speed quality above 1.25x:** tuning the stretcher for speech, or using Flash's model-side speed. Parked until there's a reason.

Unless you want to reorder, I'd go straight to M4 after M3. Rendering quality is what you'll notice on every reply, and it doesn't depend on anything else.
