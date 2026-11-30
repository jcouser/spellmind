#!/usr/bin/env node
// A release's notes from its What's new entry (core/news.mjs): the headline, the line under it and
// the highlights, then what changed. The release workflow puts them at the top of the draft (the
// maintainer, 2026-11-29: "I didn't see much of a release note on the GitHub release").
//
//   node tools/release-notes.mjs 0.8.1
//
// Prints nothing for a version without an entry.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEWS } from '../core/news.mjs';

export function releaseNotes(version, list = NEWS) {
  const e = list.find((n) => n.version === version);
  if (!e) return '';
  const out = [];
  if (e.headline) {
    out.push(`### ${e.headline}`, '');
    if (e.tagline) out.push(e.tagline, '');
    for (const f of e.features ?? []) out.push(`- **${f.title}${/[?!.]$/.test(f.title) ? "" : ":"}** ${f.text}`);
    if ((e.features ?? []).length) out.push('');
    if (e.note) out.push(`*${e.note}*`, '');
  }
  if ((e.changes ?? []).length) {
    out.push(e.headline ? '### Also changed' : "### What's changed", '');
    for (const c of e.changes) out.push(`- ${c}`);
    out.push('');
  }
  return out.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const v = String(process.argv[2] ?? '').replace(/^v/, '');
  if (!v) { console.error('usage: node tools/release-notes.mjs <version>'); process.exit(2); }
  process.stdout.write(releaseNotes(v));
}
