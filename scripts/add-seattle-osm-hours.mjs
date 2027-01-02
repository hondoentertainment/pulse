/**
 * Copy OSM opening_hours from the committed Overpass dump onto the Seattle
 * client catalog. IDs are uuid v5(osm:type:id), so the join is exact.
 * Offline. Unparseable hours are omitted, never guessed.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseOsmHours } from './osm-hours.mjs';

const OSM_NS = '8f3c2e10-6a11-5e07-9c4d-0000000000a1';
const catalogUrl = new URL('../src/lib/seattle-osm-venues.json', import.meta.url);
const dumpUrl = new URL('../supabase/seeds/seattle-osm-overpass.json', import.meta.url);

function uuidv5(name, namespace) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const hoursById = new Map();
let tagged = 0;
for (const { type, id, tags } of JSON.parse(readFileSync(dumpUrl, 'utf8')).elements) {
  if (!tags?.opening_hours) continue;
  tagged += 1;
  const hours = parseOsmHours(tags.opening_hours);
  if (hours) hoursById.set(uuidv5(`osm:${type}:${id}`, OSM_NS), hours);
}

let filled = 0;
const rows = JSON.parse(readFileSync(catalogUrl, 'utf8')).map(row => {
  const base = row.slice(0, 7);
  const hours = hoursById.get(row[0]);
  if (!hours) return base;
  filled += 1;
  while (base.length < 7) base.push('');
  return [...base, hours];
});
writeFileSync(catalogUrl, JSON.stringify(rows) + '\n');
console.log(
  `${filled} of ${rows.length} Seattle rows have hours (${tagged} tagged in the dump, ${hoursById.size} parsed)`
);
