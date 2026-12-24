/* Shared helpers for the start page and the lesson player (no libraries). */
(function () {
  'use strict';
  const K = {};
  K.WHO = 'slt-who';                                   // the signed-in student: {code, name, cls, done:[lesson codes]}
  K.read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch (e) { return null; } };
  K.write = (store, key, val) => { try { store.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } };
  K.drop = (store, key) => { try { store.removeItem(key); } catch (e) { /* private mode */ } };
  K.$ = (sel, root) => (root || document).querySelector(sel);
  K.el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  K.pause = ms => new Promise(r => setTimeout(r, ms));

  /** Text with **bold** parts, built as DOM (never as HTML). */
  K.rich = text => {
    const f = document.createDocumentFragment();
    String(text === undefined || text === null ? '' : text).split('**').forEach((part, i) => {
      if (!part) return;
      f.append(i % 2 ? K.el('strong', '', part) : document.createTextNode(part));
    });
    return f;
  };

  K.json = async url => {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.json();
  };

  /* The level of a lesson, from the exit ticket (Secure, Developing, Not yet). The bands are the school's to change: edit them here only. */
  K.LEVELS = [
    { code: 'SEC', name: 'Secure', min: 80 },
    { code: 'DEV', name: 'Developing', min: 40 },
    { code: 'NY', name: 'Not yet', min: 0 }
  ];
  K.levelFor = pct => K.LEVELS.find(l => pct >= l.min) || K.LEVELS[K.LEVELS.length - 1];

  /* A shuffle that gives the same order to the same student and question every time. */
  K.hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  K.rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  K.shuffle = (arr, seedText) => {
    const a = arr.slice(), rnd = K.rng(K.hash(seedText));
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    if (a.length > 1 && a.every((x, i) => x === arr[i])) a.push(a.shift());     // never show the answer order
    return a;
  };

  /* The results service (a Google Apps Script web app). Text/plain keeps the request simple (no CORS preflight). */
  K.call = async (service, body, ms) => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms || 20000);
    try {
      const reply = await fetch(service, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: stop.signal });
      return await reply.json();
    } finally { clearTimeout(timer); }
  };

  /* Results that could not be sent wait on this device and go out the next time a page is opened online. */
  K.outboxKey = code => 'slt-outbox:' + code;
  K.queue = (code, payload) => {
    const box = K.read(localStorage, K.outboxKey(code)) || [];
    const at = box.findIndex(p => p.attempt === payload.attempt && p.type === payload.type);
    if (at >= 0) box[at] = payload; else box.push(payload);
    K.write(localStorage, K.outboxKey(code), box.slice(-40));
  };
  K.flush = async (service, code) => {
    if (!service || !code) return;
    let box = K.read(localStorage, K.outboxKey(code)) || [];
    for (const payload of box.slice()) {
      try {
        const answer = await K.call(service, payload, 15000);
        if (!answer || !answer.ok) break;
        box = (K.read(localStorage, K.outboxKey(code)) || []).filter(p => !(p.attempt === payload.attempt && p.type === payload.type));
        K.write(localStorage, K.outboxKey(code), box);
      } catch (e) { break; }
    }
  };
  K.send = async (service, code, payload) => {
    if (!service) return 'test';                         // test mode: nothing is sent
    K.queue(code, payload);
    try {
      const answer = await K.call(service, payload, 15000);
      if (answer && answer.ok) {
        K.write(localStorage, K.outboxKey(code), (K.read(localStorage, K.outboxKey(code)) || []).filter(p => !(p.attempt === payload.attempt && p.type === payload.type)));
        return 'sent';
      }
    } catch (e) { /* offline */ }
    return 'waiting';
  };

  K.finishedKey = code => 'slt-done:' + code;
  K.finishedLocal = code => K.read(localStorage, K.finishedKey(code)) || [];

  /* Small inline icons: fixed SVG text (never built from lesson content), so there are no extra files to load. */
  const svg = (body, w) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2.4) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + '</svg>';
  K.ICON = {
    check: svg('<path d="M5 13l4.5 4.5L19 7"/>', 3),
    lock: svg('<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 018 0v3"/>', 2.2)
  };
  window.K = K;
})();
