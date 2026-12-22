'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F08: Halfway and "Thirty seconds" fall together in a one-minute segment. Derek's rule: an enabled sound always
// plays, and every visual always shows. So one Visual only choice must not silence the other cue.
const set = (page, key, value) => page.$('notify-list').querySelector('li[data-key="' + key + '"] select').change(value);
const tick = (page, key) => page.$('notify-list').querySelector('li[data-key="' + key + '"] input').change(true);
async function pair(visual) {
  const world = new World();
  const page = await control(world);
  tick(page, 'halfway');
  tick(page, 'm30');
  for (const key of visual) set(page, key, 'visual');
  page.$('start').click();
  await world.run(31_000);
  assert.equal(page.shown(), 'Halfway \u00b7 Thirty seconds', 'both are always shown');
  return page;
}
test('F08 one of the pair Visual only: the other one still sounds, and only its words are spoken', async () => {
  assert.deepEqual((await pair(['halfway'])).said(), ['Begin', 'Thirty seconds']);
  assert.deepEqual((await pair(['m30'])).said(), ['Begin', 'Halfway']);
});
test('F08 both enabled: one combined cue. Both Visual only: no sound', async () => {
  assert.deepEqual((await pair([])).said(), ['Begin', 'Halfway. Thirty seconds']);
  assert.deepEqual((await pair(['halfway', 'm30'])).said(), ['Begin']);
});
