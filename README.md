# Mboga Yetu

Farm-to-buyer produce delivery for Eldoret and Bomet. Buyers (mama mbogas, vendors and households) order from named farms and pay by M-PESA. The money is held until the buyer confirms delivery, then split between the farmer, the boda rider and Mboga Yetu, with the split shown on every price.

This repository holds the **website** and the **Android app**. Both run on one shared server and work **alongside the WhatsApp + M-PESA pilot**: the helper can enter WhatsApp orders in the same system, and the pilot tracker can be imported and exported in its own columns.

```
server/   API + database (Node.js, SQLite). Serves the website too.
web/      Website (React). Buyer, farmer, rider and admin views in one mobile-first site.
app/      Android app (Capacitor): the same website build in a native shell, talking to the same server.
docs/     Pilot playbook (pilot-playbook.md), how it fits together, and what is not built yet.
tools/    Pilot tools (WhatsApp templates, catalogue, tracker)  ← added by the pilot work
```

## Try it on your computer

Needs Node.js 24 (Node 22.13+ works for the server and website).

```bash
cd web && npm install && npm run build && cd ..
cd server && npm install
npm run seed        # made-up demo farmers, riders, buyers and tomorrow's price list
npm start           # http://localhost:8080
```

Log in with a demo number. In test mode the login code is shown on screen and M-PESA payments are simulated.

| Role | Phone |
|---|---|
| Owner (all towns, settings, import/export) | 0700000001 |
| Eldoret helper (Eldoret only) | 0700000002 |
| Farmer | 0711000001 |
| Rider | 0722000001 |
| Vendor buyer | 0733000001 |
| Household buyer | 0733000002 |

For live reloading while you change the website: `npm run dev` in `server/` and `npm run dev` in `web/` (http://localhost:5173).

Tests: `cd server && npm test` (runs a full order from listing to payout, a WhatsApp order with refund, and a tracker import).

## The order flow

Status names are the pilot tracker's, so app and pilot records line up:

**Ordered → Paid (held) → Farmer confirmed → Picked up → Delivered → Buyer confirmed → Paid out** (or Refunded / Cancelled)

1. **Farmers** list tomorrow's harvest with their price per kg. The buyer price is worked out from the commission setting and rounded up to KSh 5, as on the tracker.
2. **Buyers** order from named farms. One order can mix farms. They pay the total (produce + delivery fee) by M-PESA prompt; the money is held.
3. Each **farmer** confirms their part. When every farm has confirmed, the order moves on.
4. The **helper** assigns a **rider**, who marks pickup and delivery.
5. The **buyer** confirms (or the helper does when they reply RECEIVED on WhatsApp). This creates the payouts: each farmer gets qty × farm price, the rider gets the rider pay, Mboga Yetu keeps the rest.
6. Payouts are sent by hand from the float (enter the M-PESA code) or automatically by M-PESA B2C once that is set up. When all are paid, the order is **Paid out**.

Problems, partial refunds and full refunds are handled from the admin view; refunds come out of Mboga Yetu's share, as on the tracker.

## Running alongside the pilot

- **WhatsApp orders**: Manage → *New WhatsApp order*. New buyers get the next buyer ID automatically, keyed by phone number.
- **Farmers on basic phones**: the helper enters their price list under Manage → *Price list*, which also prints the list in WhatsApp format.
- **Tracker import/export**: Manage → *Tracker import/export*. Save a tracker tab as CSV and import it (people, then price list, then orders), or export app records in the tracker's exact columns. From the command line: `npm run import-tracker -- buyers Buyers.csv farmers Farmers.csv riders Riders.csv price-list "Price list.csv" orders Orders.csv`.
- **Same IDs**: orders `EL-0001`, buyers `B-EL-001`, farmers `F-EL-01`, riders `R-EL-01`. IDs are never reused, and app numbering continues from the highest pilot number.
- **Go-ahead check**: the six targets from the concept paper, per town, from live data.

## Settings

The owner can change these under Manage → Settings. They start as the tracker's **placeholders**, not decisions: commission 10% of farm price, delivery fee KSh 150 for vendors and KSh 100 for households, rider pay KSh 100 per delivery, prices rounded up to KSh 5, payouts by hand.

## M-PESA

Set in `server/.env` (see `.env.example`):

- `MPESA_MODE=mock` (default): payments succeed at once with fake codes.
- `MPESA_MODE=sandbox`: Safaricom Daraja sandbox. Needs a Daraja app's consumer key and secret, a shortcode and passkey, and a public HTTPS `PUBLIC_URL` for callbacks.
- `MPESA_MODE=live`: real money. **Before switching this on**, confirm with a lawyer whether holding buyers' money until delivery needs a licensed payment partner (concept paper, section 5C). This is not legal advice.

Buyer payments use M-PESA Express (STK push). Payouts use B2C, which needs a separate B2C shortcode from Safaricom; until then keep `payout_mode` on manual.

## Putting it online

The `Dockerfile` builds the website and runs the server in one container, with the database on the `/data` volume. Any host that runs a container with a persistent disk works. Set `ADMIN_PHONE`, `AUTH_SECRET` and `PUBLIC_URL`, and back up `/data/mboga.db` daily.

Before real users: plug an SMS provider into `server/src/auth.js` (login codes are only shown on screen in test mode) and set `SMS_MODE` to something other than `dev`.

## Sample photos

The website and app show sample stock photos from [Pixabay](https://pixabay.com/) (free under the Pixabay Content License): a hero picture, one picture per crop, a farm and a boda rider. They are listed in `web/scripts/stock-photos.json` and credited in `web/public/img/CREDITS.md`.

To download them, add a free Pixabay API key (https://pixabay.com/api/docs/) as the repository secret `PIXABAY_API_KEY`, then run **Actions > Fetch stock photos > Run workflow**. It saves the photos into the repo. Pages work without them and show a plain placeholder. Replace them with photos of your own farms whenever you have them, using the same file names.

## Android app

The app is the website build in a Capacitor shell, so every change to `web/` reaches both.

- **Automatic**: every push to `main` builds a debug APK in GitHub Actions (`.github/workflows/android.yml`). Set the repository variable `API_URL` to the server's HTTPS address first. Download the APK from the run's Artifacts.
- **By hand**: install Android Studio, then `cd app && npm install && VITE_API_URL=https://your-server npm run sync && npm run open`.

Before the Play Store it still needs an app icon, a signing key and a release build.
