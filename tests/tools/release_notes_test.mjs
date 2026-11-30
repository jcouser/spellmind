// The release's notes from its What's new entry (tools/release-notes.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseNotes } from '../../tools/release-notes.mjs';
import { NEWS } from '../../core/news.mjs';

test('release notes: a headline version has its highlights, then what else changed', () => {
  const md = releaseNotes('v', [{ version: 'v', headline: 'Big', tagline: 'Line.', features: [{ title: 'A', text: 'Does a.' }], note: 'Small print.', changes: ['Fixed b.'] }]);
  assert.equal(md, '### Big\n\nLine.\n\n- **A:** Does a.\n\n*Small print.*\n\n### Also changed\n\n- Fixed b.\n');
});

test("release notes: a fix version lists what's changed; a version without an entry has none", () => {
  assert.equal(releaseNotes('f', [{ version: 'f', changes: ['One.', 'Two.'] }]), "### What's changed\n\n- One.\n- Two.\n");
  assert.equal(releaseNotes('9.9.9'), '');
});

test('release notes: every news entry gives some', () => {
  for (const n of NEWS) assert.ok(releaseNotes(n.version).length > 0, n.version);
});
