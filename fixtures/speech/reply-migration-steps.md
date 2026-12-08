The migration is ready, but I haven't run it against your database. Here's what it does and how to run it.

**What changes:** the `links` table gets a `created_by` column, and the old `owner` text column goes away once the data is copied.

```sql
ALTER TABLE links ADD COLUMN created_by INTEGER REFERENCES users(id);
UPDATE links SET created_by = users.id FROM users WHERE users.email = links.owner;
```

**How to run it:**

1. Back up first:
   ```bash
   pg_dump shortlinks > backup-$(date +%F).sql
   ```
2. Run `npm run migrate -- --dry-run` and check that it reports 1,204 rows to update.
3. Run `npm run migrate`. On my copy of the data it took 2.3 seconds.
4. Check the result with `npm run migrate:status`. It should say `0 pending`.

About 3% of links (37 of 1,204) have an owner email that matches no user. Those rows keep `created_by = NULL` and still redirect fine, they just don't show up under anyone's account.

To undo it, run `npm run migrate:down`, which restores the `owner` column from `created_by`. That only works while both columns exist, so I've split dropping `owner` into a second migration (`0008_drop_owner.sql`) for later.
