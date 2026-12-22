'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F04: one round, one control tab. A second tab must not announce the same cues or overwrite the saved clock.
const blocked = page => { const el = page.$('other-tab'); return Boolean(el) && !el.hidden; };
test('F04 two tabs on one round: only one tab speaks', async () => {
  const world = new World();
  const first = await control(world);
  first.$('start').click();
  await world.run(20_000);
  const second = await world.open();
  second.voices = first.voices;
  await world.run(3_000);
  second.$('about-open').click(); // a tap, so its sound would be on
  await world.run(25_000);
  assert.deepEqual(first.said(), ['Begin', 'Fifteen seconds']);
  assert.deepEqual(second.said(), [], 'the second tab makes no sound');
  assert.equal(blocked(second), true, 'the second tab says why');
});
test('F04 Pause pressed in a second tab cannot overwrite the saved running round', async () => {
  const world = new World();
  const first = await control(world);
  first.$('start').click();
  await world.run(20_000);
  const second = await world.open();
  await world.run(3_000);
  second.$('start').click();
  await world.run(1_000);
  world.close(second);
  const again = await world.reload(first, true);
  await world.run(3_000);
  assert.equal(again.debug().timer().state, 'running', 'the saved round is the first tab\'s');
});
test('F04 "Use this tab" moves the round over; the old tab stops and stays quiet', async () => {
  const world = new World();
  const first = await control(world);
  first.$('start').click();
  await world.run(20_000);
  let second = await world.open();
  await world.run(3_000);
  assert.equal(blocked(second), true);
  second.$('other-tab-take').click();
  assert.equal(second.reloaded, true);
  second = await world.reload(second);
  second.voices = first.voices;
  await world.run(500);
  assert.equal(blocked(second), false);
  assert.equal(blocked(first), true);
  second.$('about-open').click();
  second.$('about').close();
  await world.run(25_000);
  assert.deepEqual(first.said(), ['Begin']);
  assert.deepEqual(second.said(), ['Fifteen seconds']);
  world.close(first);
  assert.equal(JSON.parse(world.storage.get('famat-mat-timer-v2')).rooms[0].run.state, 'running');
});
test('F04 a plain reload never locks the proctor out, and a browser without locks warns instead', async () => {
  const world = new World();
  let page = await control(world);
  page.$('start').click();
  await world.run(2_000);
  page = await world.reload(page);
  await world.run(3_000);
  assert.equal(blocked(page), false);
  const old = new World({ locks: false });
  const one = await control(old);
  const two = await control(old);
  await old.run(500);
  two.$('start').click();
  await old.run(500);
  assert.match(one.note(), /another tab/);
  assert.equal(blocked(one), false, 'no lock: warn only, never block');
});
