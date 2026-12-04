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
  // Published 2026-11-28 to 2026-12-01, all build-only, and each fixed only a
  // major above what its parents depend on (dayGLANCE accepts the same ones).
  'GHSA-qxr8-q827-836c': {
    disposition: 'accept', pkg: 'glob (via vite-plugin-pwa: workbox-build; electron-builder: rimraf)',
    reason: "An `ignore` pattern is not held to the braceExpandMax limit that applies to `pattern`, so one can expand at length. Only the PWA build and the desktop packager glob, with their own ignore patterns over our build output on the build machine, never outside input. Affects 13.0.5 to 14.0.5; the 13 that workbox-build and rimraf 4 are overridden to has no fix; 14.0.6 is a major above.",
    review: '2026-12-31',
  },
  'GHSA-g3hv-75wg-m249': {
    disposition: 'accept', pkg: 'minimatch (via eslint, eslint-plugin-react, electron-builder, workbox-build glob)',
    reason: 'Some patterns expand into a costly number of glob parts. Only eslint and the build tools match, against our own config and file globs on a dev or build machine, never outside input. Fixed in 11.0.1, a major above the 3, 5, 9 and 10 their parents depend on.',
    review: '2026-12-31',
  },
  'GHSA-c859-jr93-m5j4': {
    disposition: 'accept', pkg: 'minimatch (via electron-builder: app-builder-lib, @electron/universal; workbox-build glob)',
    reason: 'minimatch.escape() output can match more or less than the literal it escaped. Only the linters and build tools match, against our own file globs on a dev or build machine; nothing escapes outside input. Affects 7.4.0 to 11.0.7: the 9 and 10 their parents depend on have no fix; 11.0.8 is a major above.',
    review: '2026-12-31',
  },
  // tar: nineteen advisories published 2026-12-01 to 2026-12-03 (link escapes
  // from the extraction directory, PAX header parsing, memory and CPU
  // exhaustion, a deadlocking or crashing extract). Every 7.x is affected and
  // only tar 8 fixes them; GHSA-ph3c-p786-j4rp was fixed in 7.5.24, which is
  // what the lockfile has. Deferred, not forced with an override: tar 8 is a
  // rewrite in which extract() without `file` returns a Promise instead of a
  // stream, and node-gyp (via @electron/rebuild) pipes its header download into
  // exactly that stream (dayGLANCE's audit-check.mjs has the detail). Revisit
  // when @capacitor/cli, electron-builder and node-gyp depend on tar 8.
  ...Object.fromEntries([
    'GHSA-25mm-r35j-6hgm', 'GHSA-mhqm-9wj8-w7r4', 'GHSA-jmj2-9c5q-vw73', 'GHSA-hqgx-p3r3-2cfg',
    'GHSA-gvrf-jx37-rjv5', 'GHSA-6wwr-g865-f46r', 'GHSA-4pf9-5fpx-xmr6', 'GHSA-3wwj-8j6r-q339',
    'GHSA-98v3-7xjr-fg83', 'GHSA-wpwg-r92p-fjjh', 'GHSA-rgjp-p5j7-w36x', 'GHSA-qv2w-fc3h-pm27',
    'GHSA-p96f-8xj2-g85p', 'GHSA-mpg7-vg3p-wc3m', 'GHSA-ffhw-4r4q-5cwv', 'GHSA-7c32-79xj-j3jp',
    'GHSA-72fp-85cc-g945', 'GHSA-xm6h-2993-3ch9', 'GHSA-9hmx-4f52-v64x',
  ].map((id) => [id, {
    disposition: 'defer', pkg: 'tar (via @capacitor/cli; electron-builder: @electron/rebuild node-gyp)',
    reason: "A crafted archive can place links outside the extraction directory, forge entry attributes, or hang or crash the extract. Build-only: the Capacitor CLI extracts only the platform templates shipped inside its own package, and the desktop packager only node-gyp's Node headers, downloaded from nodejs.org over HTTPS and checked against SHA-256 sums. Fixed only in tar 8, which these tools cannot take yet (see above).",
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
