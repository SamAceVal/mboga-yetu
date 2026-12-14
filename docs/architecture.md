# How the app and website fit together

```
 Android app (Capacitor) ─┐
                          ├──>  server/  (Node.js API, SQLite)  <──>  M-PESA Daraja (STK push, B2C)
 Website (browser) ───────┘          │
                                     └──>  pilot tracker CSV import / export
 WhatsApp pilot ──(helper enters orders)──┘
```

**One server, one database.** The website and the Android app are the same React build. The app packages it with Capacitor and points it at the server with `VITE_API_URL`. A fix or feature in `web/` reaches both.

**Why this stack.** It keeps the moving parts to a minimum for a small team: one language (JavaScript) everywhere, one server to host, and a single-file SQLite database that is easy to back up. When order volume outgrows SQLite, the schema in `server/src/schema.sql` moves to PostgreSQL with few changes.

## Data model

Tables mirror the pilot tracker tabs (`tools/data-model.md`), so pilot records import as the app's first records.

| Table | Tracker tab | Key |
|---|---|---|
| `buyers` | Buyers | `buyer_id` B-EL-001, unique `phone` (also the login) |
| `farmers` | Farmers | `farmer_id` F-EL-01 |
| `riders` | Riders | `rider_id` R-EL-01 |
| `daily_prices` | Price list | date + town + crop + farmer |
| `orders` + `order_items` | Orders (line 1 fields + one row per line) | `order_id` EL-0001 + line no |
| `payments` | (M-PESA codes and payouts on Orders) | every shilling in or out, with its M-PESA code |
| `order_events` | — | audit trail of every status change |
| `settings` | Settings | commission, fees, rider pay, targets |

Phone numbers are stored as `07XXXXXXXX` everywhere (inputs like `+254 7…` are normalised), matching pilot rule 2.

## Who can do what

| Role | How someone gets it | Can |
|---|---|---|
| Buyer | Signs up in the app with their phone, or the helper enters a WhatsApp order | Order, pay, cancel before harvest, confirm delivery, report a problem |
| Farmer | Added by the owner or helper | List harvest and prices, confirm orders, see payouts |
| Rider | Added by the owner or helper | See assigned deliveries, mark pickup and delivery, see pay |
| Helper | Owner adds them with a town | Everything in the admin view for their town |
| Owner | `ADMIN_PHONE`, or added by the owner without a town | All towns, settings, tracker import |

One phone can hold several roles (for example a farmer who also buys).

## Not built yet

These are the next steps, roughly in the order the pilot will need them:

1. **SMS for login codes** (Africa's Talking or similar). Test mode shows the code on screen.
2. **SMS / USSD for farmers on basic phones** (concept paper 5E). For now the helper enters their price list.
3. **Kiswahili** text throughout.
4. **Notifications** to farmers, riders and buyers at each step (SMS or WhatsApp Business API).
5. **Route planning** for riders, and the collection-point method (week 4) as its own flow: weigh, grade and pack at one point.
6. **Weekly basket subscriptions** and supply contracts with hotels and schools (concept paper, later income).
7. **Play Store release**: icon, signing key, privacy policy (the Data Protection Act applies to buyers' phone numbers and addresses).
