'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F06: nothing that happened while the page was away may be left out or described wrongly.
test('F06 a stall over two cues reports the skipped one as well', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(40_000);
  world.stall(20_500); // passes 0:15 left and the start of minute 2
  await world.run(800);
  assert.deepEqual(page.said(), ['Begin', 'Second minute']);
  assert.match(page.note(), /Not announced.*Fifteen seconds/);
});
test('F06 back from a frozen hidden tab: the note lists the cues that came due while it was frozen', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(40_000);
  page.show(false);
  world.stall(50_000); // 1:30 on the round clock: missed 0:15 and "Second minute"
  page.show(true);
  await world.run(200);
  assert.match(page.note(), /While this page was hidden: .*Fifteen seconds \(missed\).*Second minute/);
  assert.equal(page.doc.title, 'Mu Alpha Theta Timer');
});
test('F06 a muted cue in a hidden tab is not reported as sounded; an audible one is', async () => {
  for (const muted of [true, false]) {
    const world = new World();
    const page = await control(world);
    if (muted) page.$('mute').click();
    page.$('start').click();
    page.show(false);
    await world.run(46_000);
    page.show(true);
    assert.equal(/Fifteen seconds \(sounded\)/.test(page.note()), !muted, page.note());
    assert.equal(/Fifteen seconds \(muted\)/.test(page.note()), muted, page.note());
  }
});
