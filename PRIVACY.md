# Privacy

VoDCA runs on your Mac. It has no account, no telemetry and no analytics.

## What leaves your machine

Only when you play something, and only to ElevenLabs:

- the text of the segment being spoken, after VoDCA's speech rules,
- up to 300 characters of the neighbouring segments, so the voice flows across segment boundaries,
- your voice and model choice, and your API key.

Before any text is sent, VoDCA replaces anything that looks like a credential with "redacted key": OpenAI and Anthropic keys, GitHub tokens, AWS access keys, Slack and Stripe tokens, Google API keys, JWTs and private key blocks. This runs on the original text, on each block, and once more on every field just before the request.

Capturing a reply never touches the network. ElevenLabs' own terms apply to what you send them.

## What stays on your machine

| What | Where | Kept |
|---|---|---|
| Captured replies (inbox) | `~/Library/Application Support/vodca/inbox/` | newest 500, at most 14 days |
| Hook payloads that could not be read | `~/Library/Application Support/vodca/spool/quarantine/` | until you delete them |
| Synthesized audio | `~/Library/Caches/vodca/segments/` | up to 500 MB, least recently used first out |
| Usage ledger (characters, request ids, timings, no text) | `~/Library/Application Support/vodca/usage.jsonl` | until you delete it |
| Logs (no reply or selection text at the default level; `VODCA_LOG=debug` is for troubleshooting) | `~/Library/Logs/vodca/` | until you delete them |
| ElevenLabs API key | login Keychain, item `vodca` / `elevenlabs` | until `vodca uninstall --purge` |

## Permissions

VoDCA.app asks for Accessibility, and uses it only when you press the speak-selection hotkey: it reads the selected text of the app in front, or copies it with a simulated ⌘C and then puts your clipboard back. It never restores over something you copied yourself in the meantime. The daemon needs no permission at all.

## Removing everything

`vodca uninstall --purge` removes the hooks (agent configs restored), the launch agents, all the data above and the Keychain key.
