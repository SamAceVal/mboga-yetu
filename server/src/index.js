import { openDb } from './db.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT || 8080);
const db = openDb();
createApp(db).listen(port, () => {
  console.log(`Mboga Yetu API on http://localhost:${port} (M-PESA: ${process.env.MPESA_MODE || 'mock'})`);
});
