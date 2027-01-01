#!/usr/bin/env node
// From lastGLANCE's scripts/audit-check.mjs (itself from dayGLANCE's). Keep
// the engine in step with them; the ACK list is this repo's own.
//
// Filtered `npm audit`: surfaces only advisories we have NOT already triaged.
//
// npm's own CLI can't ignore specific advisories, so this wraps
// `npm audit --json` and applies an explicit, reviewed allowlist. Every entry
// has a disposition, a reason, and a review date:
//
//   - 'defer'  : a real issue we intend to fix later (printed as a reminder)
//   - 'accept' : dev/build-only, no clean fix, negligible real risk (suppressed)
//
// Anything NOT in the list is treated as NEW and fails the check (exit 1), so a
// genuinely new vulnerability still gets attention instead of hiding in the
// dev-tooling noise. Past-due review dates print a nudge but do not fail.
//
// Run with:  npm run audit
//
// It reads the lockfiles only (--package-lock-only), so it needs no install.
// Every entry below is build/dev-time only (`npm ls <pkg> --omit=dev` finds
// none) and never ships in the app or the desktop build.

import { spawnSync } from 'node:child_process';

const ACK = {
  // The glob and minimatch advisories of 2026-11-28 to 2026-12-01
  // (GHSA-qxr8-q827-836c, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) are FIXED by
  // package.json overrides, and so are those of 2026-12-29 to 2026-12-31: glob
  // ^15.0.20 under workbox-build and rimraf and minimatch ^11.0.33 in place of
  // minimatch 9 and 10. Verified: the precache
  // list, the app.asar file list and eslint's findings are the same before and
  // after.
  //
  // tar: nineteen advisories published 2026-12-01 to 2026-12-03 (link escapes
  // from the extraction directory, PAX header parsing, memory and CPU
  // exhaustion, a deadlocking or crashing extract). Every 7.x is affected and
  // only tar 8 fixes them; GHSA-ph3c-p786-j4rp was fixed in 7.5.24, which is
  // what the lockfile has. GHSA-9239-v992-p74f, found 2026-12-05 (an
  // allocation that bypasses maxDecompressionRatio), is fixed only in tar 8
  // too. So are GHSA-5qxq-cgm8-6j7r and GHSA-343g-5v7x-x325, found 2026-12-07:
  // a deep or uncapped symlink linkpath drives quadratic work in the async
  // extract's path reservation until the process runs out of memory. Eleven more,
  // found 2026-12-31 (the last three lines below), are mostly headers that
  // node-tar reads differently from other tar programs, plus quadratic CPU work
  // and a Windows drive root kept when packing; the highest fix is in tar 8.2.1
  // or later. Deferred, not forced with an override: tar 8 is a
  // rewrite in which extract() without `file` returns a Promise instead of a
  // stream, and node-gyp (via @electron/rebuild) pipes its header download into
  // exactly that stream (dayGLANCE's audit-check.mjs has the detail). Revisit
  // when @capacitor/cli, electron-builder and node-gyp depend on tar 8.
  ...Object.fromEntries([
    'GHSA-25mm-r35j-6hgm', 'GHSA-mhqm-9wj8-w7r4', 'GHSA-jmj2-9c5q-vw73', 'GHSA-hqgx-p3r3-2cfg',
    'GHSA-gvrf-jx37-rjv5', 'GHSA-6wwr-g865-f46r', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-3wwj-8j6r-q339',
    'GHSA-98v3-7xjr-fg83', 'GHSA-wpwg-r92p-fjjh', 'GHSA-rgjp-p5j7-w36x', 'GHSA-qv2w-fc3h-pm27',
    'GHSA-p96f-8xj2-g85p', 'GHSA-mpg7-vg3p-wc3m', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-7c32-79xj-j3jp',
    'GHSA-72fp-85cc-g945', 'GHSA-xm6h-2993-3ch9', 'GHSA-9hmx-4f52-v64x', 'GHSA-9239-v992-p74f',
    'GHSA-5qxq-cgm8-6j7r', 'GHSA-343g-5v7x-x325',
    'GHSA-5vw7-xqq4-x9hg', 'GHSA-5mp5-f8vr-fwgg', 'GHSA-qm2x-gh7j-rqqf', 'GHSA-8282-h5g3-523j',
    'GHSA-844h-fxvq-x544', 'GHSA-p4w4-63wp-74wq', 'GHSA-fv35-hr65-fh5c', 'GHSA-hjrx-998g-jwmr',
    'GHSA-9pfw-68pj-348w', 'GHSA-2h56-6pjq-xv8m', 'GHSA-q375-c72j-q2hj',
  ].map((id) => [id, {
    disposition: 'defer', pkg: 'tar (via @capacitor/cli; electron-builder: @electron/rebuild node-gyp)',
    reason: "A crafted archive can place links outside the extraction directory, forge or hide entries, or hang or crash the extract. Build-only: the Capacitor CLI extracts only the platform templates shipped inside its own package, and the desktop packager only node-gyp's Node headers, downloaded from nodejs.org over HTTPS and checked against SHA-256 sums, and electron-builder's own tool archives, from its GitHub releases. No target of ours packs with tar. Fixed only in tar 8, which these tools cannot take yet (see above).",
    review: '2027-01-31',
  }])),
  // css-what: three advisories published 2026-12 (raw CSS delimiters re-emitted
  // from a parsed selector, and deeply nested selectors overflowing the stack
  // when parsed or serialized). Every css-what below 8.1.0 is affected, and
  // 8.x is ESM-only. The one copy is css-what 6 under css-select 4 under
  // node-html-parser 5.4.2, which @capacitor/assets pins exactly (still so in
  // 4.0.0, its latest); css-select 4 require()s css-what 6's API, so an
  // override is not a clean fix. Revisit when @capacitor/assets moves to a
  // node-html-parser on css-select 6.
  ...Object.fromEntries([
    'GHSA-4x64-245j-54h4', 'GHSA-2xp8-p559-r942', 'GHSA-9j36-46c5-8qff',
  ].map((id) => [id, {
    disposition: 'defer', pkg: 'css-what (via @capacitor/assets: node-html-parser, css-select)',
    reason: "A crafted CSS selector can be re-emitted with injected delimiters or exhaust the call stack. Build-only (`npm ls css-what --omit=dev` finds none): @capacitor/assets runs by hand to generate icons and splash screens. css-what parses selectors, not pages, and the only selectors it is given are two fixed strings in @capacitor/assets' own code (for reading the iPhone sizes table on Apple's design guidelines page, fetched over HTTPS). Fixed only in css-what 8.1.0, which css-select 4 cannot take (see above).",
    review: '2026-12-31',
  }])),
};

// One lockfile here (lastGLANCE's copy also audits its Stream Deck plugin).
const PROJECTS = ['.'];

// Collapse the per-package vulnerability lists into unique advisories.
const present = new Map(); // id -> { severity, title, pkgs:Set }
for (const dir of PROJECTS) {
  const res = spawnSync('npm', ['audit', '--json', '--package-lock-only'], { cwd: dir, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch {
    console.error(`Could not parse \`npm audit --json\` output in ${dir}:\n` + (res.stderr || res.stdout));
    process.exit(2);
  }
  const where = dir === '.' ? '' : `${dir}: `;
  for (const [pkg, info] of Object.entries(data.vulnerabilities ?? {})) {
    for (const v of info.via ?? []) {
      if (typeof v !== 'object') continue;
      const id = (v.url ?? '').split('/').pop() || v.title;
      if (!id) continue;
      const e = present.get(id) ?? { severity: v.severity, title: v.title, pkgs: new Set() };
      e.pkgs.add(where + (v.name ?? pkg));
      present.set(id, e);
    }
  }
}

const today = new Date().toISOString().slice(0, 10);
const rank = { critical: 4, high: 3, moderate: 2, low: 1, info: 0 };
const overdue = (r) => r && r < today;
const line = (id, e) =>
  `  [${String(e.severity || '?').padEnd(8)}] ${id}  (${[...e.pkgs].join(', ')})\n` +
  `            ${e.title || ''}`;

const unacked = [], deferred = [], accepted = [];
for (const [id, e] of present) {
  const ack = ACK[id];
  if (!ack) unacked.push([id, e]);
  else if (ack.disposition === 'defer') deferred.push([id, e, ack]);
  else accepted.push([id, e, ack]);
}

if (deferred.length) {
  console.log(`\nDeferred, intend to fix (${deferred.length}):`);
  for (const [id, e, ack] of deferred) {
    console.log(line(id, e));
    console.log(`            -> ${ack.reason}` + (overdue(ack.review) ? `  [review overdue: ${ack.review}]` : ''));
  }
}

if (accepted.length) {
  console.log(`\nAccepted, dev/build-only, no clean fix (${accepted.length}, suppressed):`);
  for (const [id, , ack] of accepted) {
    console.log(`  ${id} (${ack.pkg})` + (overdue(ack.review) ? `  [review overdue: ${ack.review}]` : ''));
  }
}

if (unacked.length) {
  unacked.sort((a, b) => (rank[b[1].severity] || 0) - (rank[a[1].severity] || 0));
  console.log(`\n[FAIL] NEW / untriaged advisories (${unacked.length}), review these:`);
  for (const [id, e] of unacked) console.log(line(id, e));
  console.log(
    `\nEach must be fixed, or added to the ACK list in scripts/audit-check.mjs\n` +
    `with a disposition, reason, and review date once triaged.`,
  );
  process.exit(1);
}

// An entry for an advisory that is no longer present is stale: say so, so the
// list shrinks as fixes land.
const stale = Object.keys(ACK).filter((id) => !present.has(id));
if (stale.length) console.log(`\nNo longer present, remove from the ACK list: ${stale.join(', ')}`);

console.log(`\n[OK] No untriaged advisories. (${deferred.length} deferred, ${accepted.length} accepted)`);
process.exit(0);
