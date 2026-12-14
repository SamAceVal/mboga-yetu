# Pilot tools

Everything needed to run the 4-week WhatsApp + M-PESA pilot in Eldoret and Bomet by hand.

| File | What it is |
|---|---|
| [whatsapp-catalogue.md](whatsapp-catalogue.md) | WhatsApp Business profile, labels, catalogue item format, starter crop codes and the daily price list (English and Kiswahili) |
| [message-templates.md](message-templates.md) | Quick-reply templates for buyers, farmers and riders, covering every step of an order from welcome to payout |
| [pilot-tracker.xlsx](pilot-tracker.xlsx) | Order log with the M-PESA payment split, farmer and rider payouts owed, delivery times, spoilage, and a weekly summary checked against the go-ahead targets |
| [data-model.md](data-model.md) | How the tracker tabs and IDs map to tables for the future Android app and website |

## How they fit together

1. **Afternoon:** farmers send what they can harvest tomorrow (`/shamba`). Enter it on the tracker's **Price list** tab; the buyer price is worked out from the farm price plus the commission on **Settings**.
2. **Evening:** post the daily price list. Buyers order by replying with crop codes. Log each item on the **Orders** tab, send `/oda`, and log the M-PESA code when they pay.
3. **Night:** send farmers `/vuna` and riders `/route`.
4. **Morning:** riders collect, weigh and deliver, and report each drop. Fill in delivery times.
5. **After delivery:** buyers reply RECEIVED. The **Farmers** and **Riders** tabs show who is owed what; pay them by M-PESA and mark the orders Paid out.
6. **End of each week:** read the **Weekly summary**. The go-ahead check compares each town with the targets in the concept paper.

## Before you start

- Open **Settings** in the tracker and set the week 1 start date, commission, delivery fees and rider pay. The values there now are placeholders.
- Replace the starter crop list with what your farmers grow.
- Delete the grey example rows.
- Give every buyer, farmer and rider an ID (see [data-model.md](data-model.md)). The future app and website will import the pilot data, so keep IDs and phone numbers consistent.
- The tracker opens in Google Sheets too (File > Import > Upload) if you'd rather share it with the local helper online.
