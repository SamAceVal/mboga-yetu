import { openDb } from './db.js';
import { createApp } from './app.js';

if (!process.env.AUTH_SECRET && process.env.SMS_MODE && process.env.SMS_MODE !== 'dev') {
  console.error('Set AUTH_SECRET before running for real users.');
  process.exit(1);
}

const port = Number(process.env.PORT || 8080);
const db = openDb();
createApp(db).listen(port, () => {
  console.log(`Mboga Yetu API on http://localhost:${port} (M-PESA: ${process.env.MPESA_MODE || 'mock'})`);
});
