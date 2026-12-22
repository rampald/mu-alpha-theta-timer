'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F09: the round is saved against the computer's clock. After that clock moves, the save must move with it,
// or a crash and reopen gives time back (or takes it away).
for (const [what, jump, counted] of [['back 30 s', -30_000, 0], ['back 1.5 s', -1_500, 0], ['ahead 1.5 s', 1_500, 0], ['ahead 60 s (sleep)', 60_000, 60_000]]) {
  test('F09 computer clock ' + what + ', then a crash: the reopened round has the same time left', async () => {
    const world = new World();
    const page = await control(world, 'individual');
    page.$('start').click();
    await world.run(20_000);
    world.wallOffset += jump;
    await world.run(5_000);
    const left = page.debug().timer().deadline - page.debug().now();
    assert.ok(Math.abs(left - (3_600_000 - 25_000 - counted)) < 200, 'the running clock follows the existing sleep rule');
    const back = await world.reload(page, true);
    const after = back.debug().timer().deadline - back.debug().now();
    assert.ok(Math.abs(after - left) < 300, 'before ' + left + ' after ' + after);
  });
}
