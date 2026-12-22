Next is finishing step 3. After that, the plan runs steps 4 through 8 in order.

| Step | Status | What it covers |
|---|---|---|
| 1 Skeleton | done | Recipe pages, list, search, deploy |
| 2 Editing | done | Add, edit, delete, photos, tags, undo |
| **3 Meal planner** | **built, not tried by you** | Weekly plan, drag a recipe onto any day |
| 4 Shopping list | next | Better ingredient handling: units, fractions, scaling, pantry staples, merging duplicates, 40+ sample recipes from your notes |
| 5 Import | | First point where pasted links, photos and CSV files get wired in, plus preview, undo and a report per source |
| 6 Sharing | | Opt-in public links and comments, per-recipe permissions, rate and size caps |
| 7 Offline | | The site becomes an installable app, with a home screen icon, a cooking mode with step highlighting and timers, and a wake lock plus larger text |
| 8 Launch | | Custom domain, backups, README with measured load times and hosting cost, demo video, repo public, a post on a cooking forum |

To finish step 3, I need you to try the planner by hand: ⌘K in Chrome and in Safari's private window, plus the drag and drop. Then I open the PR, you read it, and we settle the open points. Your test also settles the default week start, which has been undecided until now.

Two decisions are still open for later:
- **Step 7 app shell:** a service worker, or a native wrapper with a web view. Decide after step 3.
- **Photo quality above 1.25x:** tuning the resizer for food photos, or using the CDN's built-in scaling. Parked until there's a reason.

Unless you want to reorder, I'd go straight to step 4 after step 3. The shopping list is what you'll use on every trip, and it doesn't depend on anything else.
