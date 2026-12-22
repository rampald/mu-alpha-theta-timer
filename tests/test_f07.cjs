'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { World, control } = require('./dom_lite.cjs');

// F07: an enabled cue must not fail silently because speech failed.
const remote = { name: 'Online Natural', lang: 'en-US', voiceURI: 'net', localService: false };
async function voiceOnly(set) {
  const world = new World();
  const page = await control(world);
  page.$('sound-style').change('none');
  set(page);
  page.$('start').click();
  await world.run(1_000);
  return page;
}
test('F07 Voice only, offline, only online voices: a tone plays instead of silence', async () => {
  const page = await voiceOnly(p => { p.voices = [remote]; p.context.navigator.onLine = false; });
  assert.deepEqual(page.said(), []);
  assert.ok(page.tones.length > 0);
});
test('F07 Voice only and the speech engine fails (throws, or reports an error): a tone plays and the page says so', async () => {
  for (const how of ['throw', 'error']) {
    const page = await voiceOnly(p => { p.speech = how; });
    assert.ok(page.tones.length > 0, how);
    assert.match(page.text('audio-status'), /speech failed/i, how);
  }
});
test('F07 offline with an installed voice, or before the voice list has loaded, still speaks', async () => {
  for (const voices of [[remote, { name: 'Zira', lang: 'en-US', voiceURI: 'z', localService: true }], [], [{ name: 'Helena', lang: 'es-ES', voiceURI: 'h', localService: true }]]) {
    const page = await voiceOnly(p => { p.voices = voices; p.context.navigator.onLine = false; });
    assert.deepEqual(page.said(), ['Begin']);
    assert.notEqual(page.spoken[0].voice, 'Online Natural');
    assert.equal(page.tones.length, 0);
  }
});
test('F07 a word held up past its moment is dropped, not spoken late', async () => {
  const world = new World();
  const page = await control(world);
  page.$('start').click();
  await world.run(45_050);
  assert.deepEqual(page.said(), ['Begin'], 'the word follows its tone');
  world.stall(6_000);
  await world.run(500);
  assert.deepEqual(page.said(), ['Begin']);
});
