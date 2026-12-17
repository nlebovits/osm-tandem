// Build a real browser task from repository assets with all network access stubbed.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

globalThis.localStorage = {getItem: () => 'es'};
globalThis.fetch = async path => new Response(await readFile(new URL(path, import.meta.url)));
const { makeTask } = await import('../ui/task.js');
const { t } = await import('../ui/i18n.js');
assert.equal(t('Approve'), 'Aprobar');
const boundary = {
  type: 'Polygon',
  coordinates: [[[-60.61,-33.88],[-60.609,-33.88],[-60.61,-33.881],[-60.61,-33.88]]]
};
const task = await makeTask(boundary, 'Revisá los aleros.', false);
process.stdout.write(new Uint8Array(await task.arrayBuffer()));
