'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F02: the projector window must never show words from the page's start-up state ("Ready", "Ready to start").
test('F02 projector window: every visible stage word matches the control window, at Time and mid-round', async () => {
  const world = new World();
  const page = await control(world);
  page.$('popout').click();
  const pop = world.windows[1];
  page.$('start').click();
  const visible = id => { const el = pop.$(id); return el.closest('[hidden]') ? null : el.textContent; };
  for (const ms of [5_000, 41_000, 195_000]) {
    await world.run(ms);
    for (const id of ['digits', 'state-tag-text', 'mode-name', 'counter', 'clock-label']) assert.equal(visible(id), page.text(id), id);
    for (const id of ['status', 'cue-text', 'overall', 'progress-name']) {
      if (visible(id) !== null) assert.equal(visible(id), page.text(id), id + ' is stale at ' + page.text('digits') + ' ' + page.text('state-tag-text'));
    }
  }
  assert.equal(page.text('state-tag-text'), 'TIME');
  assert.equal(pop.$('room-name').tabIndex, -1, 'the room name is not a Tab stop on the projector');
});
