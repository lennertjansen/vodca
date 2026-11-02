# Privacy

VoDCA runs on your Mac. It has no account, no telemetry and no analytics.

## What leaves your machine

Only when something plays, and only to ElevenLabs. Something plays when you press play, read, or speak a selection, or, if you turned on `[capture] auto_play`, when a reply arrives:

- the text of the segment being spoken, after VoDCA's speech rules,
- the text of the next segment, which is synthesized one segment ahead so playback never stalls; it is sent even if you stop before it plays,
- up to 300 characters of the neighbouring segments as context, so the voice flows across segment boundaries,
- your voice and model choice, and your API key.

Before text is sent, VoDCA replaces credentials it recognizes with "redacted key": OpenAI and Anthropic keys (`sk-...`), ElevenLabs keys (`sk_...`), Stripe keys, GitHub tokens, AWS access keys, Slack tokens, Google API keys, JWTs and private key blocks. This runs on the original text, on each block, and once more on every field just before the request. It is pattern based: a secret in a format it does not know is sent as is. `[speech] redact = false` turns it off entirely.

Capturing a reply never touches the network. ElevenLabs' own terms apply to what you send them.

## What stays on your machine

| What | Where | Kept |
|---|---|---|
| Captured replies (inbox) | `~/Library/Application Support/vodca/inbox/` | newest 500, at most 14 days |
| Hook payloads that could not be read | `~/Library/Application Support/vodca/spool/quarantine/` | newest 500, at most 14 days |
| Synthesized audio, plus the spoken text in alignment files next to it (replies, selections and `say` alike) | `~/Library/Caches/vodca/segments/` | up to 500 MB, least recently used first out; no age limit, so it can outlive the inbox |
| Usage ledger (characters, request ids, timings, no text) | `~/Library/Application Support/vodca/usage.jsonl` | until you delete it |
| Logs (no reply or selection text at the default level; `VODCA_LOG=debug` is for troubleshooting) | `~/Library/Logs/vodca/` | until you delete them |
| ElevenLabs API key | login Keychain, item `vodca` / `elevenlabs` | until `vodca uninstall --purge` |

## Permissions

VoDCA.app asks for Accessibility, and uses it only when you press the speak-selection hotkey: it reads the selected text of the app in front, or copies it with a simulated ⌘C and then puts your clipboard back. It never restores over something you copied yourself in the meantime. The daemon needs no permission at all.

## Removing everything

`vodca uninstall --purge` removes the hooks (agent configs restored), the launch agents, all the data above, including the audio cache, and the Keychain key. It keeps your data if a service could not be stopped, and keeps the restore record of any hook it could not remove.
