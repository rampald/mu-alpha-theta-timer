'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F10: an old command must not look like a current one. The visual is still always given (Derek's rule).
const box = (page, key) => page.$('notify-list').querySelector('li[data-key="' + key + '"] input');
test('F10 "One" is taken down when the next minute starts, also with the minute cue switched off', async () => {
  const world = new World();
  const page = await control(world);
  box(page, 'countdown').change(true);
  box(page, 'boundary').change(false);
  page.$('popout').click();
  page.$('start').click();
  await world.run(59_500);
  assert.equal(page.shown(), 'One');
  await world.run(700);
  assert.equal(page.text('digits'), '01:00');
  assert.equal(page.shown(), '');
  assert.equal(world.windows[1].shown(), '', 'and on the projector');
});
test('F10 a warning noticed late is shown as earlier, not as the time left now', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(40_000);
  world.stall(13_000); // 0:07 left when the page wakes
  await world.run(50);
  assert.equal(page.text('digits'), '00:07');
  assert.equal(page.shown(), 'Earlier: Fifteen seconds');
  assert.deepEqual(page.said(), ['Begin']);
});
test('F10 a late warning whose minute is over is only listed', async () => {
  const world = new World();
  const page = await control(world);
  box(page, 'boundary').change(false);
  page.$('start').click();
  await world.run(40_000);
  world.stall(25_000);
  await world.run(50);
  assert.equal(page.shown(), '');
  assert.match(page.note(), /Not announced.*Fifteen seconds/);
});
test('F10 back on the tab: the last cue is shown again, marked as earlier when it is old', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  page.show(false);
  await world.run(55_000);
  page.show(true);
  assert.equal(page.shown(), 'Earlier: Fifteen seconds');
});
test('F10 "Time" stays plain "Time", late or not', async () => {
  const world = new World();
  const page = await control(world, 'mental');
  page.$('start').click();
  await world.run(1_000);
  world.stall(600_000);
  await world.run(50);
  assert.equal(page.shown(), 'Time');
});
