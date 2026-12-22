## Summary

The weather import works end to end 🎉 All 14 stations load, and the dashboard shows live data.

### What I checked

- ✅ Temperature: station → API → chart, all three agree within 0.1 degrees.
- ✅ Wind: the units convert correctly (m/s -> km/h).
- ⚠️ Rainfall: 2 of 14 stations report in inches, so their totals look about 25 times too small.
- ❌ Pressure: the feed returns `null` for every station since Tuesday.

### What the provider says

> Pressure readings are paused while we replace the sensors. Expect them back within ~2 weeks.

So the pressure gap isn't our bug 👍 I'd hide that tile until the feed returns.

### Next

1. Convert inches to millimeters for the two stations.
2. Hide the pressure tile when the value is `null`.
3. Add a "last updated" label, so stale data is obvious.

---

Want me to do all three in one PR, or start with the rainfall fix?
