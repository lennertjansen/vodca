The three option write-ups are ready. Each lists the trade-offs and ends with my recommendation:

```
docs/decisions/01-id-scheme.md      (issue #3, 18 lines)
docs/decisions/02-click-counts.md   (issue #4, 8 lines)
docs/decisions/03-expiry.md         (issue #7, 12 lines)
```

I'd go with the recommended option in all three. Most points are straightforward. Four are real design calls, so look at those before you reply `go`:

- **Who owns the click counter** (decision 2, issue #4 #11): I recommend Postgres owns it, and Redis only holds a few seconds of pending increments. The server then flushes the counts on a timer, on shutdown and on reconnect. The alternative, a full count in Redis, duplicates state and splits responsibility.
- **Retries** (decision 2, issue #4 #9): this splits by error type.
  - A duplicate slug or an invalid URL never retries.
  - Timeouts and connection errors retry automatically, but only before the redirect has been sent, so a visitor never gets redirected twice.
  - A failure mid-flush keeps the pending increments, and the next flush continues from there.
- **Looking up a link that's past its expiry** (decision 3): it returns a 410 page and flags the link as expired. Reviving it isn't possible until the owner extends it.
- **Slug length** (issue #3 #2): the 7-character minimum gets enforced now instead of later, because the API docs already promise it.

One point also touches the bulk import you just paused. The duplicate check I wrote compares a slug with itself, so it always passes, even for a slug someone else took in the meantime. That gets fixed with decision 1.

When you've picked, I'll build them in order: issue #3, then #4, then merge forward into the import branch. Each change starts from a failing test.
