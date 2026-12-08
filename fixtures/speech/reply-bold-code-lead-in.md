Good test run: 49 of 53 checks pass, and the 4 failures plus 5 new warnings are all real. Two of them matter most:

- **Double counting**: the redirect and the preview each record their own click, so two land at once and the rate limiter sees neither. The fix is one click per request with the slot reserved up front.
- **`server stop` from a test folder stops your real server**: the stop command checks whether any process is listening on the port, not whose folder it belongs to. The test caught this with a fake `lsof`, so your running server was not touched.

The rest: stats after a failed flush start from the end of the queue instead of what was actually saved, a retry can fire a write after shutdown, the create endpoint lost its expiry parameter in the schema refactor, the README promises config warnings the loader doesn't emit, and PR #2's checked-in schema is stale.

The details, with my suggested fix per item:

```
docs/notes/test-run-failures.md
```

Nine items. Tell me which ones to fix and I'll do them with regression tests, PR #2 first, then forward.
