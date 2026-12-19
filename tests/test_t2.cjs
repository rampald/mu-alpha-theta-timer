'use strict';
// t55502 T2: node checks for the fixes merged from the Astra and Carbon reviews (timing core and audio).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const site = path.join(__dirname, '..');
const core = require(path.join(site, 'timer-core.js'));
const { makePreset, defaultCues, Timer } = core;

const spoken = [];
globalThis.window = { speechSynthesis: {
  speaking: false, pending: false, voices: [], cancel() {}, resume() {},
  getVoices() { return this.voices; }, speak(u) { spoken.push({ text: u.text, voice: u.voice ? u.voice.name : null, lang: u.lang }); }
} };
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const { RoomAudio } = require(path.join(site, 'audio.js'));
const setOnline = value => Object.defineProperty(globalThis, 'navigator', { value: { onLine: value }, configurable: true });

function fakeAudio(style) {
  const audio = new RoomAudio(() => {});
  audio.context = { state: 'running', currentTime: 0 };
  audio.notes = [];
  audio.note = (f, start, length, st, peak) => audio.notes.push({ f, start, peak });
  audio.style = style;
  return audio;
}

test('B02: the Ready cue is just "Ready" for every question round (no "Question N." in front)', () => {
  for (const id of ['team', 'ciphering', 'relay', 'state-2027-ciphering', 'individual']) {
    const t = new Timer(makePreset(id));
    const first = t.start(0, 3)[0];
    assert.equal(first.label, 'Ready', id);
    assert.equal(first.full, 'Ready.', id);
  }
});

test('B02: "Ready", "Begin", "Time" and countdown words are never delayed behind a tone, in any sound style', () => {
  for (const style of ['chime', 'bell', 'beep', 'none']) {
    for (const tone of ['ready', 'begin', 'finish', 'tick']) assert.equal(RoomAudio.speechDelay(tone, style), 0, style + ' ' + tone);
  }
  // Ordinary warnings keep tone-then-voice (not time critical).
  assert.ok(RoomAudio.speechDelay('five', 'chime') > 300);
  assert.ok(RoomAudio.speechDelay('seconds', 'bell') > 300);
});

test('B02: play() hands "Begin" and "Time" to the voice in the same call (no timer), tone quiet underneath', () => {
  setOnline(true);
  for (const style of ['chime', 'bell', 'beep']) {
    for (const [tone, label] of [['begin', 'Begin'], ['finish', 'Time']]) {
      const audio = fakeAudio(style);
      spoken.length = 0;
      const delay = audio.play({ tone, label });
      assert.equal(delay, 0, style + ' ' + label);
      assert.deepEqual(spoken.map(s => s.text), [label], style + ' ' + label + ' spoken before play() returned');
      assert.equal(audio.speechTimer, null);
      assert.ok(audio.notes.length >= 1 && audio.notes.every(n => n.peak <= 0.15), 'tone plays quietly under the word');
    }
  }
  const audio = fakeAudio('chime');
  spoken.length = 0;
  assert.ok(audio.play({ tone: 'five', label: 'Five minutes' }) > 0);
  assert.equal(spoken.length, 0, 'a normal warning speaks after its tone');
  audio.cancel();
});

test('B05: with "each minute" switched off, a new minute still clears the old 15 SEC warning', () => {
  const cues = { ...defaultCues('team'), boundary: false };
  const t = new Timer(makePreset('team', undefined, cues));
  t.start(0, 0);
  t.tick(46000);
  assert.equal(t.stage, 'urgent');
  assert.equal(t.last.label, 'Fifteen seconds');
  t.tick(59900);
  assert.equal(t.stage, 'urgent');
  const events = t.tick(60000);
  assert.equal(events.length, 0, 'no cue is announced for the silent boundary');
  assert.equal(t.stage, 'normal');
  assert.equal(t.last, null);
  assert.equal(t.snapshot(60000).segment, 2);
  t.tick(105000);
  assert.equal(t.stage, 'urgent', 'the second minute gets its own warning');
  t.tick(120500);
  assert.equal(t.stage, 'normal');
});

test('B05: same for every round with minutes or rounds, including after a 10-second countdown', () => {
  for (const id of ['team', 'ciphering', 'relay', 'hustle', 'continuous', 'state-2027-ciphering']) {
    const base = makePreset(id);
    const cues = { ...defaultCues(id), marks: [15], boundary: false, countdown: true };
    const t = new Timer(makePreset(id, undefined, cues));
    t.start(0, 0);
    t.tick(base.segment * 1000 - 500);
    assert.equal(t.last.label, 'One', id);
    t.tick(base.segment * 1000 + 100);
    assert.equal(t.stage, 'normal', id);
    assert.equal(t.last, null, id + ': the leftover "One" is gone');
  }
});

test('B05: a long gap that crosses a boundary still ends in the right state', () => {
  const t = new Timer(makePreset('team', undefined, { ...defaultCues('team'), boundary: false }));
  t.start(0, 0);
  t.tick(70000); // one late callback: passes the 15 s cue of minute 1 and the boundary
  assert.equal(t.stage, 'normal');
  assert.equal(t.last, null);
  const on = new Timer(makePreset('team'));
  on.start(0, 0);
  on.tick(70000);
  assert.equal(on.last.label, 'Second minute', 'with the boundary cue on, it is the current cue');
});

test('B12: offline, only voices installed on the device are used, even if a network voice was chosen', () => {
  window.speechSynthesis.voices = [
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false, voiceURI: 'aria' },
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, voiceURI: 'david' },
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, voiceURI: 'zira' }
  ];
  const audio = fakeAudio('chime');
  setOnline(true);
  assert.equal(audio.pickVoice().voiceURI, 'aria');
  setOnline(false);
  assert.equal(audio.pickVoice().voiceURI, 'zira', 'best local female voice offline');
  audio.voiceURI = 'aria';
  assert.equal(audio.pickVoice().voiceURI, 'zira', 'a saved network voice is not used offline');
  setOnline(true);
  assert.equal(audio.pickVoice().voiceURI, 'aria', 'and is used again when online');
  window.speechSynthesis.voices = [];
});

test('B13 / Carbon 5: no voice list yet -> still speaks (default voice); "Voice only" with voice off -> chime, not silence', () => {
  setOnline(true);
  const audio = fakeAudio('chime');
  spoken.length = 0;
  audio.play({ tone: 'begin', label: 'Begin' });
  assert.deepEqual(spoken, [{ text: 'Begin', voice: null, lang: 'en-US' }]);
  const quiet = fakeAudio('none');
  quiet.voice = false;
  quiet.play({ tone: 'five', label: 'Five minutes' });
  assert.ok(quiet.notes.length > 0, 'falls back to the soft chime');
});
