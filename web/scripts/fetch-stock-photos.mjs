// Downloads the stock photos listed in stock-photos.json from Pixabay into public/img/,
// writes src/photos.json (which slots have a photo) and CREDITS.md.
//
//   PIXABAY_API_KEY=xxxx node scripts/fetch-stock-photos.mjs
//
// Get a free key at https://pixabay.com/api/docs/ (log in first). Pixabay asks API users to
// download images rather than hotlink them, which is what this does.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const key = process.env.PIXABAY_API_KEY;
if (!key) {
  console.error('Set PIXABAY_API_KEY (free from https://pixabay.com/api/docs/).');
  process.exit(1);
}
const listFile = join(web, 'scripts', 'stock-photos.json');
const list = JSON.parse(readFileSync(listFile, 'utf8'));
mkdirSync(join(web, 'public', 'img'), { recursive: true });

async function find(p) {
  const q = new URLSearchParams({ key, image_type: 'photo', safesearch: 'true', per_page: '10' });
  if (p.id) q.set('id', String(p.id));
  else { q.set('q', p.query); q.set('orientation', 'horizontal'); q.set('order', 'popular'); }
  const res = await fetch(`https://pixabay.com/api/?${q}`);
  if (!res.ok) throw new Error(`Pixabay API ${res.status} for ${p.slot}`);
  const hit = (await res.json()).hits?.[0];
  if (!hit) throw new Error(`No photo found for ${p.slot} ("${p.query}")`);
  return hit;
}

const credits = [];
const have = {};
for (const p of list.photos) {
  try {
    const hit = await find(p);
    const img = await fetch(hit.webformatURL); // 640 px wide: enough for cards and the hero on phones
    if (!img.ok) throw new Error(`download ${img.status}`);
    writeFileSync(join(web, 'public', 'img', `${p.slot}.jpg`), Buffer.from(await img.arrayBuffer()));
    p.id = hit.id; // pin it so the next run gets the same photo
    have[p.slot] = { by: hit.user, page: hit.pageURL };
    credits.push(`| ${p.slot} | [${hit.pageURL.split('/').filter(Boolean).pop()}](${hit.pageURL}) | ${hit.user} |`);
    console.log(`${p.slot}: ${hit.pageURL}`);
  } catch (e) {
    console.error(`${p.slot}: ${e.message}`);
  }
}

writeFileSync(listFile, JSON.stringify(list, null, 2) + '\n');
writeFileSync(join(web, 'src', 'photos.json'), JSON.stringify(have, null, 2) + '\n');
writeFileSync(join(web, 'public', 'img', 'CREDITS.md'), `# Photo credits

Stock photos from [Pixabay](https://pixabay.com/), used under the [Pixabay Content License](https://pixabay.com/service/license-summary/).
They are free for commercial use and need no attribution, but we credit the photographers anyway.
The license does not allow selling the photos as they are, or suggesting that people shown endorse Mboga Yetu.

These are **sample** pictures. Replace them with photos of your own pilot farms and produce when you have them
(save over the file with the same name in this folder).

| Used for | Pixabay photo | Photographer |
|---|---|---|
${credits.join('\n')}
`);
console.log(`${credits.length} of ${list.photos.length} photos saved.`);
