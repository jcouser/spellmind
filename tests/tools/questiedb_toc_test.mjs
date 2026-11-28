// tools/questiedb-toc.mjs, the offline reader for QuestieDB's baked data (dev tools only): a quest's
// scalar row, a table field when its presence bit is set, a value split into parts, dense and sparse
// Lua tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToc, stored, cbor, decode, at, row, field, QUEST } from '../../tools/questiedb-toc.mjs';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
// { 1 = "Ab", 17 = 16732, p = 2 }: name, zone, and startedBy (field 2, bit 2) present.
const ROW = [0xa3, 0x01, 0x62, 0x41, 0x62, 0x11, 0x19, 0x41, 0x5c, 0x61, 0x70, 0x02];
// { { 956 } }: a dense table, an NPC giver.
const STARTED = [0x81, 0x81, 0x19, 0x03, 0xbc];
// { [3] = { 270865 } }: a sparse one, an item that starts it.
const SPARSE = [0xa1, 0x03, 0x81, 0x1a, 0x00, 0x04, 0x22, 0x11];

function toc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-qdb-'));
  const file = path.join(dir, 'QuestieDB_Forever.toc');
  const started = b64(STARTED);
  fs.writeFileSync(file, [
    '## Interface: 11508',
    `## X-Quest-1-S: ${b64(ROW)}`,
    // Split in two parts, as QuestieDB stores a long value.
    '## X-Quest-1-2: ~2~',
    `## X-Quest-1-2-1: ${started.slice(0, 4)}`,
    `## X-Quest-1-2-2: ${started.slice(4)}`,
    `## X-Quest-1-3: ${b64(SPARSE)}`,
    'src\\api.lua',
  ].join('\r\n'));
  return loadToc(file);
}

test('a quest\'s row, its fields, a value in parts, dense and sparse tables', () => {
  const meta = toc();
  assert.deepEqual(row(meta, 'Quest', 1), { 1: 'Ab', 17: 16732, p: 2 });
  assert.equal(field(meta, 'Quest', 1, QUEST.zoneOrSort, false), 16732);
  assert.equal(stored(meta, 'X-Quest-1-2'), b64(STARTED), 'its parts put back together');
  assert.deepEqual(field(meta, 'Quest', 1, QUEST.startedBy, true), [[956]]);
  assert.equal(at(at(field(meta, 'Quest', 1, QUEST.startedBy, true), 1), 1), 956, 'Lua\'s t[1][1]');
  assert.equal(field(meta, 'Quest', 1, QUEST.finishedBy, true), undefined, 'its presence bit not set: not read');
  assert.deepEqual(decode(meta, 'X-Quest-1-3'), { 3: [270865] });
  assert.deepEqual(at(decode(meta, 'X-Quest-1-3'), 3), [270865], 'Lua\'s t[3] on a sparse table');
  assert.equal(row(meta, 'Quest', 2), null, 'not there');
});

test('CBOR: negative ints, floats, true, false, nil', () => {
  assert.equal(cbor(Buffer.from([0x38, 0x63])), -100);
  assert.equal(cbor(Buffer.from([0xfb, 0x40, 0x49, 0x0f, 0xdd, 0xeb, 0xd9, 0x01, 0x8e])), 50.12396);
  assert.equal(cbor(Buffer.from([0xf9, 0x3c, 0x00])), 1);
  assert.deepEqual(cbor(Buffer.from([0x83, 0xf5, 0xf4, 0xf6])), [true, false, null]);
});
