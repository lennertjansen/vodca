Write your choices here:

```
config/column-mapping.yaml
```

It has one entry per column in the export, with my suggested target already filled in. Put `keep`, `skip` or `rename: ...` in the empty action field and tell me when you're done. I'll import only what you keep, running a dry run first for each file. Keeping everything as suggested means typing `keep` in all 15 entries.

This is now a standing step: both import scripts say I write a mapping file for every new export. I also pointed the validation script at sample files that actually exist; it had been looking for a schema file and a lookup table that were never created.

Still waiting on two things:

- **Date format:** how did 05/06/2024 and 2024-06-05 come out with the new parser, and were the time zones and the totals right? The logs show the totals and both date columns parsed.
- **Samples ready to check:** PR #3 has its sample in `samples/orders/expected.csv`. The customer export has one in `samples/customers/expected.csv`.
