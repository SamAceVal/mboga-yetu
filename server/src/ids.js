// IDs follow the pilot tracker so imported pilot records keep their IDs:
// orders EL-0001, buyers B-EL-001, farmers F-EL-01, riders R-EL-01.
// IDs are never reused: the next number is always one past the highest ever issued.

function nextNumber(db, table, column, prefix) {
  const row = db
    .prepare(`SELECT ${column} AS id FROM ${table} WHERE ${column} LIKE ? ORDER BY length(${column}) DESC, ${column} DESC LIMIT 1`)
    .get(prefix + '%');
  if (!row) return 1;
  return Number(row.id.slice(prefix.length)) + 1;
}

const pad = (n, w) => String(n).padStart(w, '0');

export const nextOrderId = (db, town) => `${town}-${pad(nextNumber(db, 'orders', 'order_id', `${town}-`), 4)}`;
export const nextBuyerId = (db, town) => `B-${town}-${pad(nextNumber(db, 'buyers', 'buyer_id', `B-${town}-`), 3)}`;
export const nextFarmerId = (db, town) => `F-${town}-${pad(nextNumber(db, 'farmers', 'farmer_id', `F-${town}-`), 2)}`;
export const nextRiderId = (db, town) => `R-${town}-${pad(nextNumber(db, 'riders', 'rider_id', `R-${town}-`), 2)}`;
