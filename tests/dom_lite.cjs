'use strict';
// Offline test bench for app.js: a very small DOM, a hand-driven clock, shared localStorage, BroadcastChannel,
// Web Locks and window.open, so whole rounds, two tabs and the projector window run in Node with no browser.
// It checks behaviour (state, text, classes, what is sent to the speaker). It does not check layout or real sound.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const site = process.env.MAT_SITE ? path.resolve(process.env.MAT_SITE) :
  [path.join(__dirname, '..', 'site'), path.join(__dirname, '..')].find(d => fs.existsSync(path.join(d, 'app.js')));
const source = name => fs.readFileSync(path.join(site, name), 'utf8');

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const voidTags = new Set(['meta', 'link', 'img', 'input', 'br', 'hr']);
const entities = { nbsp: ' ', times: '\u00d7', hellip: '\u2026', middot: '\u00b7', amp: '&', lt: '<', gt: '>' };
const decode = t => t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(\w+);/g, (m, n) => entities[n] ?? m);

class Emitter {
  constructor() { this.handlers = {}; }
  addEventListener(type, fn, opts) { (this.handlers[type] ||= []).push({ fn, once: Boolean(opts?.once), capture: opts === true || opts?.capture === true }); }
  removeEventListener(type, fn) { this.handlers[type] = (this.handlers[type] || []).filter(h => h.fn !== fn); }
  fire(event, capture) {
    for (const h of [...(this.handlers[event.type] || [])]) {
      if (capture !== undefined && h.capture !== capture) continue;
      if (h.once) this.removeEventListener(event.type, h.fn);
      h.fn.call(this, event);
    }
  }
}

function makeEvent(type, init = {}) {
  return { type, isTrusted: false, detail: 0, bubbles: true, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; },
    composedPath() { return this.path || []; }, ...init };
}

function matchOne(el, simple) {
  let rest = simple;
  while (rest) {
    let m;
    if ((m = /^\*/.exec(rest))) { /* any */ }
    else if ((m = /^#([\w-]+)/.exec(rest))) { if (el.id !== m[1]) return false; }
    else if ((m = /^\.([\w-]+)/.exec(rest))) { if (!el.classList.contains(m[1])) return false; }
    else if ((m = /^\[([\w-]+)(?:(~?=)"?([^"\]]*)"?)?\]/.exec(rest))) {
      const v = el.getAttribute(m[1]);
      if (v === null) return false;
      if (m[2] === '=' && v !== m[3]) return false;
      if (m[2] === '~=' && !v.split(/\s+/).includes(m[3])) return false;
    } else if ((m = /^:disabled/.exec(rest))) { if (!el.disabled) return false; }
    else if ((m = /^[\w-]+/.exec(rest))) { if (el.localName !== m[0].toLowerCase()) return false; }
    else throw new Error('dom_lite: selector not supported: ' + simple);
    rest = rest.slice(m[0].length);
  }
  return true;
}
function matches(el, selector) {
  return selector.split(',').some(part => {
    const steps = part.trim().split(/\s+/);
    if (!matchOne(el, steps.pop())) return false;
    let up = el.parentNode;
    while (steps.length) {
      while (up && up.localName && !matchOne(up, steps[steps.length - 1])) up = up.parentNode;
      if (!up || !up.localName) return false;
      steps.pop();
      up = up.parentNode;
    }
    return true;
  });
}

class Node extends Emitter {
  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.attrs = {};
    this.childNodes = [];
    this.parentNode = null;
    this.style = {};
    this.tabIndex = 0;
    const el = this;
    this.classList = {
      list: () => (el.attrs.class || '').split(/\s+/).filter(Boolean),
      contains(c) { return this.list().includes(c); },
      add(...c) { el.attrs.class = [...new Set([...this.list(), ...c])].join(' '); },
      remove(...c) { el.attrs.class = this.list().filter(x => !c.includes(x)).join(' '); },
      toggle(c, on = !this.contains(c)) { if (on) this.add(c); else this.remove(c); return on; }
    };
    this.dataset = new Proxy({}, {
      get: (_, k) => typeof k === 'string' ? el.attrs['data-' + kebab(k)] : undefined,
      set: (_, k, v) => { el.attrs['data-' + kebab(k)] = String(v); return true; },
      ownKeys: () => Object.keys(el.attrs).filter(k => k.startsWith('data-')).map(k => camel(k.slice(5))),
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true })
    });
  }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = v; }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = v; }
  get children() { return this.childNodes.filter(n => n.localName); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] || null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.documentElement; }
  get textContent() { return this.childNodes.map(n => typeof n === 'string' ? n : n.textContent).join(''); }
  set textContent(v) { for (const c of this.children) c.parentNode = null; this.childNodes = v === '' ? [] : [String(v)]; }
  get value() {
    if (this.localName === 'select') return this._value ?? this.querySelectorAll('option')[0]?.value ?? '';
    if (this.localName === 'option') return this.attrs.value ?? this.textContent;
    return this._value ?? this.attrs.value ?? '';
  }
  set value(v) { this._value = String(v); }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== 'string') { k.remove(); k.parentNode = this; }
      this.childNodes.push(k);
    }
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter(n => n !== this);
    this.parentNode = null;
  }
  replaceChildren(...kids) { this.textContent = ''; this.append(...kids); }
  replaceWith(node) {
    const p = this.parentNode;
    node.remove();
    p.childNodes[p.childNodes.indexOf(this)] = node;
    node.parentNode = p;
    this.parentNode = null;
  }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let n = this; n && n.localName; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = n => { for (const c of n.children) { if (matches(c, sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }; }
  getClientRects() { return [this.getBoundingClientRect()]; }
  get offsetWidth() { return 100; }
  focus() { this.ownerDocument.activeElement = this; }
  select() {}
  showModal() { this.open = true; }
  close(value) { if (value !== undefined) this.returnValue = value; this.open = false; this.fire(makeEvent('close')); }
  dispatch(event) {
    const chain = [];
    for (let n = this; n; n = n.parentNode) chain.push(n);
    chain.push(this.ownerDocument);
    event.target = this;
    event.path = chain;
    for (const n of [...chain].reverse()) if (!event.stopped) n.fire(event, true);
    for (const n of chain) if (!event.stopped) n.fire(event, false);
    return event;
  }
  // A person's click: trusted, so the page may turn its sound on. No pointer series is simulated.
  click(trusted = true) {
    if (this.disabled || this.closest('[inert]')) return;
    this.dispatch(makeEvent('click', { isTrusted: trusted }));
    const dialog = this.localName === 'button' && this.attrs.type !== 'button' ? this.closest('dialog') : null;
    if (!dialog || !dialog.open) return;
    const submit = makeEvent('submit', { submitter: this });
    dialog.fire(submit);
    if (!submit.defaultPrevented) dialog.close(this.attrs.value ?? '');
  }
  change(value) {
    if (typeof value === 'boolean') this.checked = value; else if (value !== undefined) this.value = value;
    this.dispatch(makeEvent('change', { isTrusted: true }));
  }
}
for (const name of ['hidden', 'inert', 'disabled', 'checked', 'open']) {
  Object.defineProperty(Node.prototype, name, {
    get() { return name in this.attrs; },
    set(v) { if (v) this.attrs[name] = ''; else delete this.attrs[name]; }
  });
}

function parse(doc, html) {
  const root = new Node(doc, 'html');
  let at = root;
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([\w-]+)>|<([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>|([^<]+)/gi;
  for (const m of html.matchAll(re)) {
    if (m[1]) {
      let n = at;
      while (n && n.localName !== m[1].toLowerCase()) n = n.parentNode;
      if (n && n !== root) at = n.parentNode;
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const el = tag === 'html' ? root : new Node(doc, tag);
      for (const a of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.attrs[a[1]] = decode(a[2] ?? '');
      if (tag === 'html') continue;
      at.append(el);
      if (!voidTags.has(tag)) at = el;
    } else if (m[4]) at.append(decode(m[4]));
  }
  return root;
}

class World {
  constructor({ locks = true, origin = 'https://timer.test', start = 1_800_000_000_000 } = {}) {
    this.steady = 0;          // milliseconds of real, steady time
    this.wallOffset = start;  // Date.now() = steady + wallOffset; change it to move the computer's clock
    this.timers = new Map();
    this.nextTimer = 1;
    this.storage = new Map();
    this.windows = [];
    this.channels = [];
    this.origin = origin;
    this.lock = null;
    this.useLocks = locks;
  }
  later(win, fn, ms, every) {
    const id = this.nextTimer++;
    this.timers.set(id, { win, fn, at: this.steady + Math.max(0, Number(ms) || 0), every: every ? Math.max(1, ms) : 0 });
    return id;
  }
  static async settle() { for (let i = 0; i < 12; i++) await null; await new Promise(r => setImmediate(r)); }
  // Runs every timer due in the next ms milliseconds, in order.
  async run(ms) {
    const end = this.steady + ms;
    await World.settle();
    for (;;) {
      let due = null;
      for (const [id, t] of this.timers) if (t.at <= end && !t.win.frozen && (!due || t.at < due[1].at)) due = [id, t];
      if (!due) break;
      const [id, t] = due;
      this.steady = Math.max(this.steady, t.at);
      if (t.every) t.at = this.steady + t.every; else this.timers.delete(id);
      t.fn();
      await World.settle();
    }
    this.steady = end;
    await World.settle();
  }
  // Time passes with no page running (a long stall): the next beat finds everything overdue.
  stall(ms) { this.steady += ms; }

  request(win, options, fn) {
    if (this.lock && options.ifAvailable) return Promise.resolve(fn(null));
    if (this.lock && options.steal) {
      const old = this.lock;
      this.lock = null;
      const e = new Error('stolen');
      e.name = 'AbortError';
      old.reject(e);
    }
    return new Promise((resolve, reject) => {
      const mine = { win, reject };
      this.lock = mine;
      Promise.resolve(fn({ name: 'lock' })).then(v => { if (this.lock === mine) this.lock = null; resolve(v); }, reject);
    });
  }
  async open(query = '', opener = null) { const w = this.make(query, opener); await World.settle(); return w; }
  make(query = '', opener = null, session = new Map()) {
    const world = this;
    const win = new Emitter();
    const doc = new Emitter();
    Object.assign(win, { frozen: false, closed: false, opener, session, query, spoken: [], tones: [], voices: [], speech: 'ok', name: '' });
    doc.documentElement = parse(doc, source('index.html'));
    doc.body = doc.documentElement.querySelector('body');
    doc.activeElement = doc.body;
    doc.visibilityState = 'visible';
    doc.title = 'Mu Alpha Theta Timer';
    doc.createElement = tag => new Node(doc, tag.toLowerCase());
    const byId = new Map(); // The page asks for the same few elements ten times a second.
    doc.getElementById = id => {
      let el = byId.get(id);
      if (!el || el.id !== id || !el.isConnected) byId.set(id, el = doc.documentElement.querySelector('#' + id));
      return el;
    };
    doc.querySelector = s => doc.documentElement.querySelector(s);
    doc.querySelectorAll = s => doc.documentElement.querySelectorAll(s);
    doc.elementFromPoint = () => doc.getElementById('cue-banner');
    const store = map => ({ getItem: k => map.has(k) ? map.get(k) : null, removeItem: k => { map.delete(k); },
      setItem(k, v) {
        if (map === world.storage && world.storageBroken) throw new Error('storage refused');
        map.set(k, String(v));
        if (map === world.storage) for (const w of world.windows) if (w !== win && !w.closed) world.later(w, () => w.fire({ type: 'storage', key: k, newValue: String(v) }), 0);
      } });
    class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(FakeDate.now()); } static now() { return Math.floor(world.steady + world.wallOffset); } }
    const opened = world.steady;
    class Utterance { constructor(text) { this.text = text; } }
    const speech = new Emitter();
    Object.assign(speech, { speaking: false, pending: false, cancel() { win.cancels = (win.cancels || 0) + 1; }, resume() {}, getVoices: () => win.voices,
      speak(u) {
        if (u.volume === 0) return;
        if (win.speech === 'throw') throw new Error('no speech');
        if (win.speech === 'error') { world.later(win, () => u.onerror?.({ error: 'synthesis-failed' }), 5); return; }
        win.spoken.push({ text: u.text, at: world.steady, voice: u.voice?.name ?? null });
      } });
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
    class Audio extends Emitter {
      constructor() { super(); this.state = 'suspended'; this.destination = {}; }
      get currentTime() { return world.steady / 1000; }
      createGain() { return { gain: param(), connect: x => x, disconnect() {} }; }
      createOscillator() {
        const osc = { frequency: param(), connect: x => x, disconnect() {}, start(t) { if (osc.type) win.tones.push({ hz: osc.frequency.value, at: t * 1000 }); },
          stop(t) { if (t !== undefined) world.later(win, () => osc.onended?.(), t * 1000 - world.steady); } };
        return osc;
      }
      async resume() { this.state = 'running'; this.fire({ type: 'statechange' }); }
    }
    class Channel extends Emitter {
      constructor(name) { super(); this.name = name; this.win = win; world.channels.push(this); }
      postMessage(data) {
        const copy = JSON.stringify(data);
        for (const c of world.channels) if (c !== this && c.name === this.name && !c.win.closed) world.later(c.win, () => c.fire({ type: 'message', data: JSON.parse(copy) }), 0);
      }
    }
    const post = (from, to) => data => {
      const copy = JSON.stringify(data);
      world.later(to, () => to.fire({ type: 'message', data: JSON.parse(copy), origin: world.origin, source: to.viewOf(from) }), 0);
    };
    // How this window sees another one (postMessage carries the sender).
    const views = new Map();
    win.viewOf = other => {
      if (!other) return null;
      if (other === win) return win.context;
      if (!views.has(other)) views.set(other, { postMessage: post(win, other), focus() {}, get closed() { return other.closed; } });
      return views.get(other);
    };
    const location = { href: world.origin + '/index.html' + query, search: query, protocol: 'https:', origin: world.origin, hash: '',
      reload() { win.reloaded = true; } };
    const context = vm.createContext({
      console, URL, URLSearchParams, Promise, FormData: class { getAll() { return []; } },
      document: doc, location, navigator: { onLine: true, ...(world.useLocks ? { locks: { request: (_, o, fn) => world.request(win, o, fn) } } : {}) },
      localStorage: store(world.storage), sessionStorage: store(session), Date: FakeDate,
      performance: { now: () => world.steady - opened },
      setTimeout: (fn, ms) => world.later(win, fn, ms), setInterval: (fn, ms) => world.later(win, fn, ms, true),
      clearTimeout: id => world.timers.delete(id), clearInterval: id => world.timers.delete(id),
      BroadcastChannel: Channel, AudioContext: Audio, speechSynthesis: speech, SpeechSynthesisUtterance: Utterance,
      getComputedStyle: () => ({ visibility: 'visible', display: 'block' }), innerWidth: 1280, innerHeight: 800,
      Option: function (text, value) { const o = new Node(doc, 'option'); o.textContent = text; o.attrs.value = String(value); return o; },
      addEventListener: (...a) => win.addEventListener(...a), removeEventListener: (...a) => win.removeEventListener(...a),
      open(url, name) {
        const target = world.windows.find(w => !w.closed && w.name === name && name !== '_blank');
        if (target) { target.navigatedBy = win; target.opener = win; return win.viewOf(target); }
        const w = world.make(new URL(url).search, win);
        w.name = name;
        return win.viewOf(w);
      }
    });
    context.window = context;
    Object.defineProperty(context, 'opener', { get: () => win.opener && !win.opener.closed ? win.viewOf(win.opener) : win.opener ? { closed: true, postMessage() {} } : null });
    win.context = context;
    win.doc = doc;
    win.$ = id => doc.getElementById(id);
    win.text = id => win.$(id).textContent;
    win.debug = () => context.MATTimerDebug;
    win.said = () => win.spoken.map(s => s.text);
    win.shown = () => win.$('cue-banner').classList.contains('show') ? win.text('cue-banner') : '';
    win.note = () => win.$('proctor-note').hidden ? '' : win.text('proctor-note-text');
    win.show = visible => { doc.visibilityState = visible ? 'visible' : 'hidden'; doc.fire(makeEvent('visibilitychange')); };
    world.windows.push(win);
    vm.runInContext(['timer-core.js', 'audio.js', 'app.js'].map(source).join('\n;\n'), context, { filename: 'app.bundle.js' });
    return win;
  }
  // Closes a page. crash: no goodbye, so nothing is saved on the way out.
  close(win, crash = false) {
    if (!crash) win.fire(makeEvent('pagehide'));
    win.closed = true;
    for (const [id, t] of this.timers) if (t.win === win) this.timers.delete(id);
    if (this.lock?.win === win) this.lock = null;
  }
  async reload(win, crash = false) {
    this.close(win, crash);
    const next = this.make(win.query, win.opener, win.session);
    next.name = win.name;
    for (const w of this.windows) if (w.opener === win) w.opener = next;
    await World.settle();
    return next;
  }
}

// One control window with sound on, the Ready countdown off, and the chosen round type.
async function control(world, preset = 'team', { lead = '0', query = '' } = {}) {
  const w = await world.open(query);
  await world.run(50);
  w.voices = [{ name: 'Zira', lang: 'en-US', voiceURI: 'zira', localService: true, default: true }];
  w.$('about-open').click();
  w.$('about').close();
  w.$('lead-in').change(lead);
  if (preset !== 'team') w.$('preset').change(preset);
  await world.run(50);
  return w;
}

module.exports = { World, control, site, source };
