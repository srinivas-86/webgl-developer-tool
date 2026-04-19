// Test runner — auto-discovers and runs every *.test.js under tests/unit.
// Each test file is a standalone Node script that exits non-zero on failure.

import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UNIT_DIR = resolve(__dirname, 'unit');

const files = readdirSync(UNIT_DIR).filter((f) => f.endsWith('.test.js')).sort();
let failedSuites = 0;
const suiteResults = [];

console.log('━'.repeat(60));
console.log(`  Running ${files.length} test suite(s)`);
console.log('━'.repeat(60));

for (const f of files) {
  const path = resolve(UNIT_DIR, f);
  const start = Date.now();
  const res = spawnSync(process.execPath, [path], {
    stdio: 'inherit',
    encoding: 'utf8',
  });
  const ms = Date.now() - start;
  const ok = res.status === 0;
  suiteResults.push({ file: f, ok, ms });
  if (!ok) failedSuites++;
}

console.log('━'.repeat(60));
console.log('  Summary');
console.log('━'.repeat(60));
for (const r of suiteResults) {
  const icon = r.ok ? '✓' : '✗';
  const pad = r.file.padEnd(36);
  console.log(`  ${icon} ${pad} ${r.ms}ms`);
}
console.log('━'.repeat(60));
console.log(`  ${suiteResults.length - failedSuites} passed, ${failedSuites} failed`);
console.log('━'.repeat(60));

process.exit(failedSuites > 0 ? 1 : 0);
