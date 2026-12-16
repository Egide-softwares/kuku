# Poultry farm spec: answers to the five open questions

Dec 16, 2026 · @Someone

Each of the spec's five open questions has a recommended default below, so the build can start without waiting. Every default is a guess, made from what the spec already says (ISA Brown layers, Rwanda, an offline-first PWA, three roles). Confirm or correct each one, and the spec can then be updated in a separate step.

| Question | Recommended default | Confidence |
| --- | --- | --- |
| Chick supplier records | Make a hatch date and written vaccination record a condition of purchase | Guess |
| Farm size at launch | 2 houses, about 2,000 birds, 3 workers, 1 manager, 1 owner | Guess |
| Worker phones | Budget Android phones on Chrome, at least one shared | Guess |
| Vaccination programme | The farm's regular private vet drafts it, checked against RAB advice | Guess |
| Stock adjustment approval | Owner approves changes over 5% of the balance, or over a fixed amount per item | Guess |

## 1. Chick supplier records

**Question:** Can the month-old chick supplier give a hatch date and a written vaccination record?

**Recommended default (guess):** Ask for both in writing before each purchase, and treat them as a condition of buying. Assume the supplier can give a hatch date but that the vaccination record may be partial or verbal at first.

**Reasoning:**

- The spec already handles a missing record safely: the batch opens with a health warning, earlier doses are never assumed, and an estimated hatch date is marked "age estimated".
- Month-old chicks may arrive in the middle of the Gumboro series (days 15–32), so a written record changes which doses are given that week.
- Marek's is given at the hatchery only, so its proof can only come from the supplier.

**What it changes in the build:** Nothing in the design. It decides how often the "health warning" and "age estimated" paths are used, and whether the batch-opening screen should ask for a photo of the supplier's record.

- [ ] Confirm: does your current supplier give a hatch date and a written vaccination record?

## 2. Farm size at launch

**Question:** How many houses, birds and workers will the system cover at launch?

**Recommended default (guess):** One farm with 2 houses, about 2,000 ISA Brown layers in 1–2 batches, 3 workers, 1 manager and 1 owner. Plan for up to 10 houses and 20,000 birds without a redesign.

**Reasoning:**

- The spec is written for a small, hands-on farm: workers assigned to houses, one manager, and an owner who approves.
- At this size every device can hold its houses' full recent history, and a single Supabase project on a small paid plan covers the load.
- Every record already carries a farm ID, so growth is a matter of adding houses and users, not changing the schema.

**What it changes in the build:** The test data, how much history each worker's phone downloads, and the hosting plan. Above roughly 10 houses, the dashboard would need filtering by house group.

- [ ] Confirm: number of houses, birds and workers at launch.

## 3. Worker phones

**Question:** Which phones do the workers use, and are any shared?

**Recommended default (guess):** Workers use their own budget Android phones (about 2 GB of memory, Chrome, prepaid data that often runs out), and at least one phone is shared between workers. No iPhones among workers.

**Reasoning:**

- Budget Android phones are the most likely case for farm staff, and Chrome on Android supports installable PWAs, offline storage and web push well.
- Assuming a shared phone means building the per-worker PIN from the start, which the spec already describes. Removing it later is easy; adding it late is not.
- Running out of data is why the spec sends SMS for critical alerts and keeps every daily screen working offline.

**What it changes in the build:** The test devices for the "under a minute, offline, own phone" test, the size of the app download, and whether the shared-phone PIN is in stage 1. If any worker uses an iPhone, they must add the app to the home screen before push alerts work.

- [ ] Confirm: phone models, Android or iPhone, and which phones are shared.

## 4. Vet supplying the vaccination programme

**Question:** Which vet will supply the vaccination programme?

**Recommended default (guess):** The farm's regular private vet writes the programme, and it is checked against current RAB (Rwanda Agriculture and Animal Resources Development Board) advice for the district. The district veterinary officer is the fallback if there is no regular vet.

**Reasoning:**

- The spec found no current official Rwandan schedule, and Hy-Line advises designing the programme with a local vet, so a named vet must own it.
- The vet who knows the local disease pressure can say whether the Newcastle template needs its high-risk version.
- The same vet is the one the app's safeguards call: vet advice on file before any medication plan, and new advice before a withdrawal period is shortened.

**What it changes in the build:** Nothing in the design. It blocks activating the first medication plan in stage 3 until the vet's programme is entered, with their name, phone and licence number in the vet contacts.

- [ ] Confirm: the vet's name and whether they will supply the programme in writing.

## 5. Stock adjustment approval threshold

**Question:** What size of stock adjustment should need the owner's approval?

**Recommended default (guess):** A manager's adjustment needs the owner's approval when it is more than 5% of the item's current balance, or more than the fixed amount below, whichever is smaller. Any adjustment to an antibiotic always needs approval.

| Stock | Approval needed above | Why this amount |
| --- | --- | --- |
| Feed | 50 kg (one bag) | A whole missing bag is worth a second look |
| Eggs | 2 trays (60 eggs) | Covers normal breakage counting errors |
| Medicines and vaccines | 1 pack or vial | Small, costly items tied to withdrawal records |
| Antibiotics | Any amount | Links to withdrawal periods and vet advice |

**Reasoning:**

- A percentage alone lets a large stock lose a lot unnoticed, and a fixed amount alone flags every change to a small stock. Using the smaller of the two covers both.
- The amounts are stored as settings, not code, so they can be tuned after the first batch like the spec's other thresholds.
- Adjustments below the threshold still need a reason and still appear in the audit log.

**What it changes in the build:** The approval rule for adjusted stock movements in stage 4, and default values in the settings screen.

- [ ] Confirm: the percentage and the fixed amounts, or give your own.
