# Pilot data model (for the future app and website)

The Android app and website will come after the pilot and run alongside it, so the tracker is laid out as tables that can be imported straight into a database. Each tab is one table, row 1 is the header, and there is one record per row.

| Tab | Future table | Key | Links to |
|---|---|---|---|
| Buyers | `buyers` | Phone (`07XXXXXXXX`), plus Buyer ID `B-EL-001` | |
| Farmers | `farmers` | Farmer ID `F-EL-01` | |
| Riders | `riders` | Rider ID `R-EL-01` | |
| Price list | `daily_prices` | Date + Town + Crop + Farmer ID | Farmers |
| Orders | `orders` (line 1 fields) and `order_items` (one per row) | Order ID `EL-0001` + Line # | Buyers (phone), Farmers, Riders |
| Settings | `settings` / config | | |

Town codes: `EL` Eldoret, `BO` Bomet (add `NY` for Nanyuki later).

**Rules that keep the data importable**

1. Never reuse, rename or recycle an ID, even after someone leaves the pilot.
2. Type phone numbers the same way everywhere: `07XXXXXXXX`, no spaces. The app will use the phone number as the buyer's login and the M-PESA payout number.
3. Use the drop-downs for Town, Crop, Unit, Status and the IDs, so there are no spelling variants to clean up.
4. Don't add columns in the middle of a tab; add new ones at the end.
5. Keep the Order Status values as they are. They match the app's planned order flow: Ordered → Paid (held) → Farmer confirmed → Picked up → Delivered → Buyer confirmed → Paid out (or Refunded / Cancelled).

**Export:** in Excel or Google Sheets, save each tab as CSV. The headers become the field names.
