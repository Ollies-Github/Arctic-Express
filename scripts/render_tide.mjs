// Rebuild the homepage's dated NOAA sample and its first-paint image.
// Run from any directory with Node and cwebp installed.
import {readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {renderTide} from '../web/tide-print.mjs';

const file = path => new URL('../' + path, import.meta.url);
const catalog = JSON.parse(readFileSync(file('explorer/public/catalog.json'), 'utf8'));
const records = catalog.records.coast;
const hourly = [];
for (let start = 0; start < records.length; start += 10) {
  const bucket = records.slice(start, start + 10);
  hourly.push(['anchor', 'value'].map(field =>
    Number((bucket.reduce((total, row) => total + Number(row[field]), 0) / bucket.length).toFixed(4))));
}
const sample = {
  hourly,
  rows: records.slice(0, 3).map(row => ({
    utc: row.id.split(' ')[1], observed: Number(row.anchor), predicted: Number(row.value), residual: row.residual,
  })),
  sources: catalog.sources.coast,
  count: records.length,
};
const width = 1220, height = 650;
const rgba = renderTide(width, height, hourly);
const rgb = Buffer.alloc(width * height * 3);
for (let i = 0; i < width * height; i++) {
  for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgba[i * 4 + c];
}
const ppm = Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), rgb]);
const result = spawnSync('cwebp', ['-quiet', '-q', '90', '-o', fileURLToPath(file('web/tide-print.webp')), '--', '-'], {input: ppm});
if (result.status !== 0) throw new Error(result.error?.message || result.stderr.toString());
writeFileSync(file('web/tide-sample.json'), JSON.stringify(sample, null, 2) + '\n');
