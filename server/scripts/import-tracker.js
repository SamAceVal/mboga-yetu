// Import the pilot tracker. In Excel or Google Sheets, save each tab as CSV, then run:
//   npm run import-tracker -- buyers Buyers.csv farmers Farmers.csv riders Riders.csv price-list "Price list.csv" orders Orders.csv
// Order matters: people first, then the price list, then orders.
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { importTab, TABS } from '../src/tracker.js';

const args = process.argv.slice(2);
if (!args.length || args.length % 2) {
  console.error(`Usage: import-tracker <tab> <file.csv> [<tab> <file.csv> ...]\nTabs: ${TABS.join(', ')}`);
  process.exit(1);
}
const db = openDb();
for (let i = 0; i < args.length; i += 2) {
  const r = importTab(db, args[i], readFileSync(args[i + 1], 'utf8'));
  console.log(`${r.tab}: ${r.imported} imported`);
}
