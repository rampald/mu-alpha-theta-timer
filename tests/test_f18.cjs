'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F18: settings saved before the State Speed / Mental warnings changed get the new warnings and keep every other choice.
const speed = 'state-2027-speed-math', mental = 'state-2027-mental-math';
test('F18 old saves gain 1 min + 15 s and keep Visual only, a silent Time and extra warnings', async () => {
  const world = new World();
  const cues = (marks, visual, more) => ({ marks, boundary: true, halfway: false, countdown: false, finish: true, visual, ...more });
  world.storage.set('famat-mat-timer-v2', JSON.stringify({ voice: true, rooms: [
    { id: speed, name: 'A', cues: { [speed]: cues([300], { begin: true, finish: true }, { countdown: true }) } },
    { id: mental, name: 'B', cues: { [mental]: cues([75], { m75: true }, { finish: false }) } }
  ] }));
  world.storage.set('famat-mat-timer-mydefaults', JSON.stringify({ saved: '2026-12-18', settings: {}, cues: { [mental]: { marks: [75], visual: { finish: true } } } }));
  const page = await world.open();
  const [a, b] = page.debug().rooms().map(r => JSON.parse(JSON.stringify(r.cues)));
  assert.deepEqual(a.marks, [300, 60, 15]);
  assert.deepEqual(a.visual, { begin: true, finish: true });
  assert.equal(a.countdown, true);
  assert.deepEqual(b.marks, [60, 15]);
  assert.deepEqual(b.visual, { m60: true, m15: true });
  assert.equal(b.finish, false);
  const mine = page.debug().myDefaults().cues[mental];
  assert.deepEqual([...mine.marks], [60, 15]);
  assert.equal(mine.visual.finish, true);
});
test('F18 a choice made in the current version is never migrated again', async () => {
  const world = new World();
  let page = await control(world, speed);
  page.$('notify-list').querySelector('li[data-key="m60"] input').change(false);
  page = await world.reload(page);
  assert.deepEqual([...page.debug().rooms()[0].cues.marks], [15]);
});
