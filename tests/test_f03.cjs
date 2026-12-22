'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F03: two control windows (a browser without Web Locks, so both can run) must not share one projector picture.
test('F03 each control window drives only its own projector window', async () => {
  const world = new World({ locks: false });
  const a = await control(world, 'individual');
  const b = await control(world, 'mental');
  a.$('popout').click();
  await world.run(300);
  b.$('popout').click();
  await world.run(300);
  assert.equal(world.windows.length, 4, 'the second control window opens its own projector window');
  const [, , popA, popB] = world.windows;
  a.$('start').click();
  await world.run(3_000);
  b.$('start').click();
  for (let i = 0; i < 40; i++) {
    await world.run(250);
    assert.equal(popA.text('mode-name'), 'Individual');
    assert.equal(popB.text('mode-name'), 'Mental Math');
  }
  assert.equal(popA.text('digits'), a.text('digits'));
  assert.equal(popB.text('digits'), b.text('digits'));
});
test('F03 the projector window still reconnects after a reload, and after the control tab is closed and reopened', async () => {
  const world = new World();
  let page = await control(world, 'individual');
  page.$('popout').click();
  const pop = world.windows[1];
  page.$('start').click();
  await world.run(5_000);
  page = await world.reload(page);
  await world.run(4_000);
  assert.equal(pop.text('digits'), page.text('digits'));
  assert.equal(pop.$('popout-wait').hidden, true);
  world.close(page, true);
  page = await world.open();
  await world.run(8_000);
  assert.equal(page.debug().timer().state, 'running');
  assert.equal(pop.text('digits'), page.text('digits'));
  assert.equal(pop.$('popout-wait').hidden, true);
});
