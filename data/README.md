# Data

The `*.json` files here are the challenge data pack, unchanged:
https://github.com/Namainchick/arbio-bbh-2026 (its `data/` folder). Everything in it is invented. It is a
snapshot taken on Saturday 28 November 2026 at 10:00 (Europe/Berlin); the seed moves every time in it by
whole weeks so the snapshot falls in the current week.

| File | What |
|---|---|
| `_meta.json` | Snapshot time, time zone, the organisation's id |
| `properties.json` | Cities, properties and buildings, linked by `pmsId` / `parent` |
| `units.json` | The apartments, their own layer (they inherit the rest; their own values win) |
| `reservations.json` | Stays around the snapshot |
| `conversations.json` | Guest chats with their messages (kept as the pack has them, not seeded) |
| `knowledge.json` | Knowledge entries the team wrote |
| `people.json` | Teams, colleagues, cleaners, technicians, owners, the automatic replies |
| `cleaning_and_repairs.json` | The cleaning and repair plan (imported as jobs) |
| `smart_locks.json` | Lock devices and each reservation's codes |
| `emails.json` | The shared ops mailbox |
| `situations.json` | The example situations (not played by the seed) |

`stayfix/` holds what we add and the pack has no field for:

| File | What |
|---|---|
| `stayfix/overlay.json` | Each team's kind, display name, city, lead and person on duty; structured shifts; owners' approval limits and contract terms; building names and districts; keybox codes the pack names only in messages; demo positions of people who share their location |
| `stayfix/floor_plans.json` | Floor plans drawn on our platform: every pack apartment and the Lindenhof courtyard |
| `stayfix/apartment_files.json` | Every apartment's files written by our team, as pages of lines the seed turns into PDFs: a short guide to each appliance with usage notes, house rules, a check-in guide, a Wi-Fi card, the building and waste sheet, an emergency sheet. No code in any of them |
| `stayfix/vacant_units.json` | Twenty demo apartments kept free for the demo's new guests: in Lindenhof and Kanalblick, and in seven invented houses (five Berlin neighbourhoods, two in Vienna) with their property and building layers, addresses and coordinates. Units like the pack's with equipment and how to use it, their smart locks (one personal code for the building door and the apartment), Kanalblick's key box codes, floor plans. No stays and no cleaning plan: when all twenty are taken, a new guest is told so |
| `stayfix/appliances.json` | The pack's appliances with a model and how to use them (programmes, child locks, what a blinking light means), by equipment id, and the appliances a flat has that the pack does not list (hob, oven, TV, kettle) |
| `stayfix/replays/*.json` | Frozen situations: the rows a recorded run left (`situation`, `snapshot`, `refs.reservationResourceId`, `rows` by table), imported on request (the Board's "Import demo data", `POST /demo/replays`), ending just before now on the stays' own days |
