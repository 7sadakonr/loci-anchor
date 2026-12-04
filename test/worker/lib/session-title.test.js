import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTitleReader } from '../../../src/worker/lib/session-title.js';

const ID = '11111111-2222-3333-4444-555555555555';
const ai = (aiTitle) => `${JSON.stringify({ type: 'ai-title', aiTitle, sessionId: ID })}\n`;
const custom = (customTitle) => `${JSON.stringify({ type: 'custom-title', customTitle, sessionId: ID })}\n`;

function setup(text) {
  const projectsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loci-titles-'));
  fs.mkdirSync(path.join(projectsDir, 'some-project'));
  const file = path.join(projectsDir, 'some-project', `${ID}.jsonl`);
  if (text !== undefined) fs.writeFileSync(file, text);
  return { file, read: createTitleReader({ projectsDir }), projectsDir };
}

test('the newest title Claude gave the session is its name', () => {
  const { read } = setup(ai('First') + '{"type":"user"}\n' + ai('ชื่อใหม่'));
  assert.equal(read(ID), 'ชื่อใหม่');
});

test('a name the person gave wins over a later generated one', () => {
  const { read } = setup(ai('Generated') + custom('Mine') + ai('Generated again'));
  assert.equal(read(ID), 'Mine');
});

test('a record only quoted inside another line is not a title', () => {
  const { read } = setup(`${JSON.stringify({ type: 'user', message: ai('Quoted') })}\n{"type":"ai-title" broken\n`);
  assert.equal(read(ID), null);
});

test('what is added later is read, a half-written line once it is whole', () => {
  const { read, file } = setup(ai('One'));
  assert.equal(read(ID), 'One');
  const next = ai('สอง');
  fs.appendFileSync(file, next.slice(0, 20));
  assert.equal(read(ID), 'One');
  fs.appendFileSync(file, next.slice(20));
  assert.equal(read(ID), 'สอง');
  fs.writeFileSync(file, ai('New'));
  assert.equal(read(ID), 'New');
});

test('only a session id is looked up, and a missing transcript has no name', () => {
  const { read, projectsDir } = setup();
  fs.writeFileSync(path.join(projectsDir, 'secret.jsonl'), ai('Secret'));
  for (const bad of ['../secret', 'secret', '', null, undefined, `${ID}/..`]) assert.equal(read(bad), null, String(bad));
  assert.equal(read(ID), null);
  assert.equal(createTitleReader({ projectsDir: path.join(projectsDir, 'nowhere') })(ID), null);
});
