# Privacy

VoDCA runs on your Mac. It has no account, no telemetry and no analytics.

## What leaves your machine

Only when something plays, and only to ElevenLabs. Something plays when you press play, read, or speak a selection, or, if you turned on `[capture] auto_play`, when a reply arrives:

- the text of the segment being spoken, after VoDCA's speech rules,
- the text of the next segment, which is synthesized one segment ahead so playback never stalls; it is sent even if you stop before it plays,
- up to 300 characters of the neighbouring segments as context, so the voice flows across segment boundaries,
- your voice and model choice, and your API key.

Before text is sent, VoDCA replaces credentials it recognizes with "redacted key". It recognizes exactly these shapes:

- OpenAI and Anthropic style keys: `sk-` followed by 20 or more letters, digits, `-` or `_` (covers `sk-proj-...` and `sk-ant-...`).
- ElevenLabs keys: `sk_` followed by 40 or more lowercase hex characters.
- Stripe secret keys: `sk_live_...` and `sk_test_...`. Not restricted (`rk_`) or publishable (`pk_`) keys.
- GitHub tokens: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` and fine-grained `github_pat_` tokens.
- AWS access key IDs: `AKIA...` and `ASIA...`, 20 characters. Not the secret access key that goes with them, which has no recognizable shape.
- Slack tokens: `xoxb-`, `xoxp-`, `xoxa-`, `xoxo-`, `xoxs-`, `xoxr-`.
- Google API keys: `AIza` followed by 35 characters.
- JWTs: three dot-separated parts where the first two start with `eyJ`.
- PEM private key blocks, from `-----BEGIN ... PRIVATE KEY-----` to the matching `END` line.

A match counts only when it is not glued to a letter or digit on either side. This runs on the original text, on each block, and once more on every field just before the request. It is pattern based: anything else, such as a password, a connection string, a bearer token in another format or a key of a service not listed, is sent as is. `[speech] redact = false` turns it off entirely.

Redaction applies to what is sent, not to what is stored: the inbox on your disk keeps the original text.

Capturing a reply never touches the network. ElevenLabs' own terms apply to what you send them.

## What stays on your machine

| What | Where | Kept |
|---|---|---|
| Inbox: every captured agent reply, every selection you speak and every `vodca say` text, in full and unredacted. With each: time, kind, agent, a hash of the text, where playback last was, and, for replies, the agent's session and prompt ids, the working directory, and the app or terminal the agent ran in; for selections, the app the text came from | `~/Library/Application Support/vodca/inbox/` | newest 500 items, at most 14 days; checked on every new item and hourly |
| Spool: what a hook hands over, one file per reply: the hook's whole payload from the agent (reply text included), the working directory and the app or terminal | `~/Library/Application Support/vodca/spool/` | deleted as soon as the daemon has read it, normally at once; while the daemon is not running the files wait there, with no age limit |
| Quarantine: hook payloads the daemon could not make sense of, same content as the spool, each with a one-line reason | `~/Library/Application Support/vodca/spool/quarantine/` | newest 500, at most 14 days; checked at start and hourly |
| Audio cache: synthesized audio, plus the text as it was sent (after speech rules and redaction) in alignment files next to it; replies, selections and `say` alike | `~/Library/Caches/vodca/segments/` | up to 500 MB, least recently used first out; no age limit, so it can outlive the inbox |
| Usage ledger: one line per request with time, item id, segment number, character count, ElevenLabs credits and request id, status and timings; no text | `~/Library/Application Support/vodca/usage.jsonl` | until you delete it |
| Install records: for each agent hook, the path of the agent's config file and a full copy of that file as it was before the hook went in, so uninstall can put it back | `~/Library/Application Support/vodca/installs/` | until that hook is uninstalled |
| Logs of the daemon and the app: ids, agent names, character counts, file names and errors; no reply or selection text at the default level (`VODCA_LOG=debug` is for troubleshooting) | `~/Library/Logs/vodca/` | until you delete them; they are not rotated |
| Config file, only if you create it; VoDCA never writes it | `~/.config/vodca/config.toml` | until you delete it |
| Launch agents that start the daemon and the app at login | `~/Library/LaunchAgents/dev.vodca.daemon.plist`, `dev.vodca.helper.plist` | until `vodca uninstall` |
| Socket and lock file of the running daemon; no content | `~/Library/Application Support/vodca/` | while the daemon runs |
| ElevenLabs API key | login Keychain, item `vodca` / `elevenlabs` | until `vodca uninstall --purge` |

A copy of an agent config in the install records holds whatever that config held, which for some agents includes environment variables or tokens you put there yourself. The files in the inbox, spool, quarantine, cache, ledger, install records and logs are created readable by your user only.

## Permissions

VoDCA.app asks for Accessibility, and uses it only when you press the speak-selection hotkey: it reads the selected text of the app in front, or copies it with a simulated ⌘C and then puts your clipboard back. It never restores over something you copied yourself in the meantime. The daemon needs no permission at all.

## Removing everything

`vodca uninstall --purge` removes the hooks (agent configs restored), the launch agents, all the data above, including the audio cache, and the Keychain key. It keeps your data if a service could not be stopped, and keeps the restore record of any hook it could not remove.
