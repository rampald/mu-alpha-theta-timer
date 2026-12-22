'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F11: no command after End, and no command from the old question after Next.
test('F11 End confirmed on the instant of a warning: nothing is shown or said after the stop', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(44_950);
  page.$('stop').click();
  world.stall(60); // the warning is due, and the proctor confirms before the next beat
  page.$('confirm-yes').click();
  await world.run(1_000);
  assert.equal(page.debug().timer().state, 'stopped');
  assert.deepEqual(page.said(), ['Begin']);
  assert.equal(page.shown(), '');
});
test('F11 Time still wins when End is confirmed on the last instant', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(239_950);
  page.$('stop').click();
  world.stall(60);
  page.$('confirm-yes').click();
  await world.run(100);
  assert.equal(page.debug().timer().state, 'finished');
  assert.equal(page.said().at(-1), 'Time');
});
test('F11 "Time" still waiting for the browser\'s sound is dropped by Next, not announced over the new question', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(239_000);
  const ctx = page.debug().audio.context;
  let wake;
  ctx.state = 'suspended';
  ctx.resume = () => new Promise(r => { wake = () => { ctx.state = 'running'; r(); }; });
  page.$('about-open').click(); // a tap asks for the sound again; the browser is slow to answer
  page.$('about').close();
  await world.run(2_000);
  const before = page.said().length;
  page.$('start').click(); // Next question
  wake();
  await world.run(200);
  assert.equal(page.debug().timer().question, 2);
  assert.equal(page.said().length, before);
  assert.equal(page.shown(), '');
});
