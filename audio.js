'use strict';
/* Mu Alpha Theta Timer - room audio. Synthesized Web Audio tones (no files, works offline) and speech.
 * t55502: soft chime / bell / classic beep / voice only, smooth envelopes, best female voice by default,
 * any installed voice selectable. The app always shows the visual cue before calling play().
 */

const FEMALE = /\b(aria|jenny|michelle|ana|emma|ava|samantha|allison|susan|zira|hazel|libby|sonia|natasha|clara|karen|moira|tessa|fiona|victoria|serena|nicky|joanna|salli|kendra|kimberly|ivy|kathy|veena|catherine|female|woman)\b|google us english/i;
const MALE = /\b(david|mark|guy|christopher|eric|roger|steffan|daniel|alex|fred|tom|aaron|arthur|rishi|ryan|george|james|male|man)\b/i;

const SOUND_STYLES = {
  chime: 'Soft chime',
  bell: 'Bell',
  beep: 'Classic beep',
  none: 'Voice only (no tone)'
};

class RoomAudio {
  constructor(onChange) {
    this.onChange = onChange;
    this.context = null;
    this.pending = null;
    this.master = null;
    this.nodes = new Set();
    this.volume = 0.75;
    this.muted = false;
    this.voice = true;
    this.voiceURI = '';
    this.style = 'chime';
    this.speechTimer = null;
    this.error = '';
  }

  get ready() {
    return this.context?.state === 'running';
  }

  unlock() {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) {
        this.error = 'Audio is unavailable in this browser.';
        this.onChange();
        return;
      }
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.connect(this.context.destination);
        this.context.addEventListener('statechange', this.onChange);
        this.applyVolume();
      }
      if (!this.ready && !this.pending) this.pending = this.context.resume().then(() => {
        this.error = '';
        this.onChange();
      }).catch(() => {
        this.error = 'Sound is blocked. Tap Test sound to try again.';
        this.onChange();
      }).finally(() => { this.pending = null; });
      this.onChange();
    } catch {
      this.error = 'Could not start sound. Visual cues are still active.';
      this.onChange();
    }
  }

  applyVolume() {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  voices() {
    try { return window.speechSynthesis?.getVoices() || []; } catch { return []; }
  }

  englishVoices() {
    return this.voices().filter(v => /^en([-_]|$)/i.test(v.lang));
  }

  // Higher is better: female, natural, US English; local voices when offline.
  static score(v, online) {
    let s = 0;
    if (FEMALE.test(v.name)) s += 20;
    if (MALE.test(v.name) && !FEMALE.test(v.name)) s -= 20;
    if (/natural|neural|online|premium|enhanced/i.test(v.name)) s += online ? 6 : -2;
    if (/^en[-_]us$/i.test(v.lang)) s += 4;
    if (v.localService) s += online ? 1 : 8;
    if (v.default) s += 1;
    return s;
  }

  pickVoice() {
    const all = this.voices();
    if (this.voiceURI) {
      const chosen = all.find(v => v.voiceURI === this.voiceURI);
      if (chosen) return chosen;
    }
    const english = all.filter(v => /^en([-_]|$)/i.test(v.lang));
    if (!english.length) return null;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    return english.slice().sort((a, b) => RoomAudio.score(b, online) - RoomAudio.score(a, online))[0];
  }

  // Kept for older callers.
  localVoice() { return this.pickVoice(); }

  cancel() {
    clearTimeout(this.speechTimer);
    if (this.voice || this.speechTimer !== null) {
      try { window.speechSynthesis?.cancel(); } catch { /* No speech engine. */ }
    }
    this.speechTimer = null;
    for (const node of this.nodes) {
      try { node.stop(); } catch { /* This one has already ended. */ }
    }
    this.nodes.clear();
  }

  static motif(tone) {
    return ({
      ready: [523], begin: [523, 784], boundary: [587, 440], quarter: [392, 523], halfway: [440, 523],
      five: [440, 554, 659], minute: [659, 659], seconds: [988, 988, 988], tick: [880],
      finish: [784, 587, 392], test: [523, 659, 784]
    })[tone] || [523];
  }

  // One note with a smooth attack and a natural decay. No square waves, no clicks.
  note(frequency, start, length, style, peak) {
    const ctx = this.context;
    const partials = style === 'bell' ? [[1, 1], [2.76, 0.35], [5.4, 0.12]] :
      style === 'beep' ? [[1, 1]] : [[1, 1], [2, 0.18], [3, 0.06]];
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.linearRampToValueAtTime(peak, start + (style === 'beep' ? 0.015 : 0.008));
    if (style === 'beep') envelope.gain.setValueAtTime(peak, start + length * 0.7);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
    envelope.connect(this.master);
    for (const [ratio, level] of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = style === 'beep' ? 'triangle' : 'sine';
      osc.frequency.value = frequency * ratio;
      g.gain.value = level;
      osc.connect(g).connect(envelope);
      this.nodes.add(osc);
      osc.onended = () => { this.nodes.delete(osc); osc.disconnect(); g.disconnect(); };
      osc.start(start);
      osc.stop(start + length + 0.02);
    }
  }

  // event: { tone, label, speech }. Returns the delay before speech starts (ms).
  play(event, options = {}) {
    this.cancel();
    if (!this.ready || this.muted || !this.volume) return 0;
    const style = options.style || this.style;
    const notes = style === 'none' ? [] : RoomAudio.motif(event.tone);
    const gap = style === 'bell' ? 0.22 : style === 'beep' ? 0.16 : 0.18;
    const length = style === 'bell' ? 0.9 : style === 'beep' ? 0.14 : 0.55;
    const time = this.context.currentTime + 0.015;
    notes.forEach((frequency, i) => {
      const last = i === notes.length - 1;
      this.note(frequency, time + i * gap, event.tone === 'finish' && last ? length * 1.6 : length, style,
        event.tone === 'tick' ? 0.16 : 0.26);
    });
    const speak = options.voice ?? this.voice;
    const voice = speak && this.pickVoice();
    const text = event.speech ?? event.label;
    let delay = 0;
    if (voice && text && typeof SpeechSynthesisUtterance === 'function') {
      delay = notes.length ? Math.round((notes.length - 1) * gap * 1000 + 160) : 0;
      this.speechTimer = setTimeout(() => {
        this.speechTimer = null;
        try {
          const speech = new SpeechSynthesisUtterance(text);
          speech.voice = voice;
          speech.lang = voice.lang;
          speech.volume = this.volume;
          speech.rate = 1;
          window.speechSynthesis.speak(speech);
        } catch { /* Tones and the visual cue still work. */ }
      }, delay);
    }
    return delay;
  }
}

if (typeof module === 'object' && module.exports) module.exports = { RoomAudio, SOUND_STYLES, FEMALE, MALE };
