# Farm rules

The thresholds and calculations in Kuku, and where each one is set.

These values are working defaults. The farm has not confirmed them yet, and neither the answers in [open-questions-answers.md](open-questions-answers.md), which assume about 2,000 birds, 3 workers, the time zone Africa/Kigali and sign-in by email. Review them with the farm and its vet before real use.

A rule that names both a TypeScript file and a database function exists in both places: the phone needs it offline, and the server enforces it. Change them together.

## Rules

| Rule | Value | Where to change it |
| --- | --- | --- |
| High deaths in a day | over 0.5% of the birds, or over twice the 7-day average, and at least 3 | Settings (percentage), `src/domain/settings.ts` and the database trigger |
| History on a phone | 14 days for closed batches, everything for open ones | `app.refresh_windows` |
| Stock movements and farm care on a phone | 30 days (`phone_days`); older months on demand, kept 3 days after the page closes | `app.refresh_phone_windows`, `app.refresh_care_windows`, `ON_DEMAND_TTL` |
| Stock on a phone | the server's balance plus what the phone has not uploaded yet | `stock_balances`, `app.refresh_stock` |
| Oldest record accepted without a flag | 7 days | `app.check_movement` |
| Written down on a later day | today and the 7 days before it, but not before the birds came in. Counting stock or birds is always of now, and so are medicine deliveries | `app.day_of` and `src/components/when.tsx` |
| Daily record is complete when | deaths are entered, even as zero. Feed, water and temperature are optional | `src/features/daily.tsx` |
| Missing daily record | shown the next day on the home screen | `src/features/home.tsx` |
| Same eggs counted twice | two people, same house, within 30 minutes | `app.check_egg_collection` |
| Eggs in the store | good and dirty ones. Broken eggs never enter | `app.store_collection` |
| Large change after counting the stock | over 5% of what is there, or over 50 kg of feed or 60 eggs, and every change to antibiotics: waits for the owner. Until then it does not count. Stock recorded as thrown away does not wait | `farm_settings`, `src/domain/settings.ts` and `app.needs_approval` |
| Feed for the day | live birds × the breed's grams for their age | `src/domain/feed.ts` and `app.target_at` |
| Little feed | more than 10% below that | `low_feed_pct` |
| Days of feed left | stock divided by the average use of the last 7 full days | `src/domain/feed.ts` and `app.low_feed` |
| Who is alerted, and from when | the specification's starting values | Alerts, Alert settings (owner) |
| Passed on to the owner | the next morning, once, if nobody took it on: missed vaccination or medicine, doubled deaths, drop in laying or water, low feed. Only the missed vaccination is in the specification | Alert settings |
| Times | morning 6:00, evening check 18:00, quiet from 21:00. Only many deaths and doubled deaths are sent at night | `app.setting` |
| Tray | 30 eggs | `src/domain/eggs.ts` |
| Cleaning checklist | six steps: litter and manure out, washed, feeders and water lines cleaned, repairs, disinfected, dry with fresh litter in. Product and dilution are needed for disinfecting | `src/domain/cleaning.ts` and `app.cleaning_steps` |
| House that needs cleaning | any house a batch has left, until every step is recorded on or after that day, in one or more records. A new house needs none, and the same batch may come back | `src/domain/cleaning.ts` and `app.needs_cleaning` |
| Rest between batches | two weeks. A shorter one only shows a warning | `src/domain/cleaning.ts` |
| Who reads visitors | owner, managers, and whoever wrote the visit down. Visits leave phones after 90 days and stay on the server | stage 5 migration |
| Photos | one size, at most 1280 pixels, without location data | `src/lib/photos.ts` |
| Vet advice on file | a visit, or a phone call or message with a photo of the vet's paper. Without the photo a treatment may start, but it is marked as missing the paper | stage 3 migration |
| Withdrawal period | the longer of the medicine's label and the vet's advice. Only newer advice on file shortens it | stage 3 migration |
| Last day of a withdrawal | still on hold. Eggs are free the day after | `src/domain/health.ts` and the stage 3 migration |
| Plan items from before a batch arrived | medicines and vaccines: ask the supplier. Others are left out | stage 3 migration |
| Plan items become tasks | 14 days ahead | stage 3 migration |
| The demo vaccination programme | an example only. The farm's vet must supply the real one | Plans |
| Egg collection offered | from 2 weeks before the breed's first-egg week, or whenever eggs were written down that day. Never for a meat breed. The house type only adds a warning for young or meat birds in a laying house | Plans, breed (week, default 18), and `src/domain/laying.ts` |
| Laying percentage in reports | eggs divided by the birds in the evening, over days with eggs on record only. A day without any counts as not written down | `src/domain/reports.ts` |
| Feed per dozen eggs, feed conversion | only days that have both feed and eggs. Conversion needs weighed eggs | `src/domain/reports.ts` |
| Eggs per hen housed | eggs divided by the birds on the day of the first egg | `app.report_batch_totals` |
| Mortality from week 5 | deaths from day 28 on, divided by the birds alive then | `app.report_batch_totals` |
| Days and weeks | up to 31 days each day, beyond that each week. At most 400 days | `src/domain/reports.ts` and `farm_report` |
| Long lists | 20 to 50 records at a time. Collections open on 7 days, a house on 14, alerts and the change log on 30, visitors on 90, other lists on all time | `useListFilter` in each screen |
| Records stuck on a phone, no backup | alerts after 12 hours to managers, and after 2 days to the owner | Alert settings |
| Backups | every night at 2:00, one for each of the last 14 days | `BACKUP_AT` and `BACKUP_KEEP`, see [deployment.md](deployment.md) |
| Two-step login | offered to owners and managers, the owner is reminded on Home. Not forced | `src/features/two-step.tsx` |
| Viewer role | sees all houses and records, no phone numbers | RLS and sync streams |
| Moves at the right age | layers leave brooding at 6 weeks and go into laying 2 weeks before their first eggs; broilers go to fattening at 3 weeks | `nextMove` in `src/domain/laying.ts` |
| Market weight | 2 kg live weight when the breed gives none; a day-old chick counts as 40 g | breed sheet on Plans, `src/domain/broilers.ts` |
| Feed per kilo of meat | feed given to the batch, divided by the weight alive now plus the weight sold, less the chicks' weight on arrival | `broilerFigures` in `src/domain/broilers.ts` |
| Isolation house | the only house type that holds birds of several batches; each keeps its own count and daily record | `app.check_shared_house()` |
| Flagged records | a manager or owner marks one as checked, once; it then leaves "Needs a look" | `record_reviews` |
| Weekly summary | Monday at the farm's morning hour, to the owner | Alert settings |

## Known limits

- An invitation is sent by the owner, as a link. The server does not email it.
- Reports cover one farm at a time, also for somebody with several.
- The PIN on a shared phone keeps people's records apart. It does not encrypt the data.
- Photos can be added to the daily record and to vet advice only. Seeing one again later needs internet.
- No SMS, by the owner's choice. A person without push messages sees alerts only when they open the app.
- On an iPhone, push messages need the app on the home screen first.
- Push messages have been tested with the tests' own push service and in Chrome on a computer, not yet through Google, Apple or Mozilla to a real phone.
- Cleaning counts by day. A cleaning recorded earlier on the same day the last birds left also counts.
- Visitor details are personal data. How long the server keeps them is still open, see [data-protection.md](data-protection.md).
- A phone that lost its second step needs a spare phone or somebody with access to the database.
- Backups are not encrypted by the app. Keep them on an encrypted disk.
- Periods for workers stop at the 14 days their phones keep, and at 30 days for alerts and 90 for visitors for everyone.
- Owners, managers and viewers see older stock and care records, and closed batches, only after their phone has been online once to fetch them. Those leave the phone again 3 days after the page closes.
- A checked record shows who checked it and when in place of its flags. Unchecked ones leave the home screen after 7 days.
- The tests have passed in browsers on a computer, not yet by hand on real phones. The plan's test for stage 2, a worker finishing a house in under a minute on their own phone, is still to be done.
