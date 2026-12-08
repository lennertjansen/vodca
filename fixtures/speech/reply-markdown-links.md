The rate limiter is in, and it follows the approach from the [token bucket write-up](https://example.com/blog/token-bucket) you sent. I opened [PR #12](https://github.com/someuser/shortlinks/pull/12) for it.

- Limits are per API key, 60 requests a minute by default. See the [configuration reference](docs/config.md#rate-limits) for the other settings.
- A blocked request gets a 429 with a `Retry-After` header, as [RFC 6585](https://www.rfc-editor.org/rfc/rfc6585) describes.
- The admin page at <http://localhost:8080/admin> shows who is close to their limit.

If you'd rather use a sliding window, [this comparison](https://example.com/blog/rate-limit-algorithms "Rate limit algorithms compared") explains the trade-off well. The short version: a sliding window is smoother, a token bucket is cheaper.

More background is at https://example.com/docs/limits if you want it.
