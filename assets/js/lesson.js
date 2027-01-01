/* The lesson player for the Tanzanian lessons: slide pictures, a voice read by an AI copy of a human voice, and questions that stop the lesson.
   Forked on 23 Dec 2026 from the Silverleaf Business Studies player (screens, Back and Next, review mode, questions, results). What is different here:
   - every screen plays its own part (from, to) of ONE lesson audio file, and the slide picture changes with the voice;
   - the questions of a checkpoint appear when the voice of that screen has stopped;
   - the stages (Engage, Explore ...) are optional, and the results are the exit ticket (Secure, Developing, Not yet).
   Moving about: Home, Back and Next buttons, the Left and Right arrow keys, and a list of the lesson's screens.
   A finished lesson opens in REVIEW mode: every screen can be read and every question tried again, but nothing is saved or sent and
   no new attempt starts. "Start this lesson again" is the only way to begin a fresh attempt. */
(async function () {
  'use strict';
  const { $, el, read, write, rich } = K;
  const lead = c => c + (/[.?!:]$/.test(c) ? ' ' : ': ');      // an instruction line in front of a question: "Exit ticket: ..." but not "... is it in?: ..."
  const STAGE = {}, STG = {};                                  // stage id -> name, and -> the stage itself (filled from the lesson)
  const MODE_LABEL = { predict: 'Your prediction', check: 'Check your understanding', apply: 'Apply it', quiz: 'Question', reflect: 'Think about it', write: 'In your own words' };
  const MEDIA = new Set(['slide', 'figure', 'gallery', 'video', 'clip', 'link', 'book']);        // shown beside the text on a wide screen (unless they wait for the end of the voice)
  const AFTER = 100000000;                                     // "show this when the voice has stopped"
  const REFLECT_THANKS = 'Your honest answer helps you see what to learn next.';
  const main = $('#main');
  const fail = text => { main.replaceChildren(el('p', 'card', text)); };
  if (!$('#rail') || !$('#tNext') || !$('#again')) { fail('This page is out of date. Reload it (press Ctrl+R, or pull down on a phone) to carry on.'); return; }   // an old copy of the page was kept by the browser
  const params = new URLSearchParams(location.search);
  const CODE = /^[A-Za-z0-9_-]+$/.test(params.get('l') || '') ? params.get('l') : '';
  const WANT_REVIEW = params.get('review') === '1';

  const me = read(sessionStorage, K.WHO) || read(localStorage, K.WHO);
  if (!me || !me.code) { location.replace('../'); return; }
  let CFG, L, T = {};
  try { CFG = await K.json('../config.json'); } catch (e) { return fail('The lesson could not be loaded. Check your internet and reload the page.'); }
  const TEST = !CFG.service;
  const meta = CFG.lessons.find(l => l.code === CODE);
  if (!meta || meta.ready === false) return fail('This lesson was not found. Go back to your lessons and choose one.');
  const doneSet = new Set([...(me.done || []), ...K.finishedLocal(me.code)]);
  if (!TEST && CFG.lock !== false) {                          // lessons open one by one in each subject (guidance for students, not security)
    const order = CFG.lessons.filter(l => l.subject === meta.subject && l.ready !== false).sort((a, b) => a.term - b.term || a.week - b.week || String(a.badge || a.code).localeCompare(String(b.badge || b.code)));
    const next = order.find(l => !doneSet.has(l.code));
    if (!doneSet.has(CODE) && (!next || next.code !== CODE)) { location.replace('../'); return; }
  }
  try { L = await K.json(`../lessons/${CODE}/lesson.json`); } catch (e) { return fail('This lesson is not ready yet. Go back to your lessons.'); }
  if (meta.audio) { try { T = await K.json(`../lessons/${CODE}/timings.json`); } catch (e) { T = {}; } }
  document.title = `${L.title} · Silverleaf Academy`;

  /* ---------- the lesson as a list of screens and questions */
  const SCREENS = [], QS = [];
  L.stages.forEach(st => { STAGE[st.id] = st.name; STG[st.id] = st; st.screens.forEach(sc => SCREENS.push(Object.assign({}, sc, { stage: st.id }))); });
  SCREENS.forEach((sc, i) => (sc.questions || []).forEach(q => QS.push({ q, sc, stage: sc.stage, i })));
  const NS = SCREENS.length;
  const QBY = Object.fromEntries(QS.map(x => [x.q.id, x]));
  const SBY = Object.fromEntries(SCREENS.map((s, i) => [s.id, i]));
  const firstOf = {}, lastOf = {};
  SCREENS.forEach((s, i) => { if (!(s.stage in firstOf)) firstOf[s.stage] = i; lastOf[s.stage] = i; });
  const screenName = sc => sc.title || (sc.type === 'results' ? 'Your results' : sc.id);

  /* ---------- results service and waits
     LEG: a results service is connected, so results go out in the old pages' way (legacy.js); in test mode nothing is sent.
     pace(): the waits of the retry rule (see liveQuestion) are multiplied by this; only the tests change it (window.PACE). */
  const LEG = !TEST;
  const pace = () => (typeof window.PACE === 'number' ? window.PACE : 1);

  /* ---------- saved state (answers survive a reload)
     With a service connected the attempt gets its number and start time when the learner presses Start or Continue (as on the old pages): see legacyBegin(). */
  const KEY = `slt-lesson:${me.code}:${CODE}`;
  const fresh = () => { const now = Date.now(); return { v: 1, n: NS, i: -1, max: -1, ans: {}, judged: {}, startedAt: LEG ? '' : new Date(now).toISOString(), attempt: LEG ? '' : `${me.code}|${CODE}|${now}`, secs: 0, stagesDone: {}, finished: false, sent: '' }; };
  let S = read(localStorage, KEY);
  if (!S || S.v !== 1 || S.n !== NS) S = fresh();
  let REVIEW = false;                                          // true while a finished lesson is only being looked at again: nothing is saved or sent
  let HERE = -1;                                               // the screen on show (-1 = the start screen); a saved lesson still remembers its own S.i
  const completed = () => doneSet.has(CODE) || !!S.finished;   // finished before (on this or another device) or just now
  const save = () => { if (!REVIEW) write(localStorage, KEY, S); };
  setInterval(() => { if (!REVIEW && !document.hidden && S.i >= 0 && !S.finished) { S.secs++; if (S.secs % 15 === 0) save(); } }, 1000);
  addEventListener('pagehide', save);
  Legacy.flush(CFG.service, me.code);                          // results that could not be sent earlier go out now (test mode: nothing happens)

  /* ---------- audio: ONE file for the whole lesson; each screen plays its own part of it (from and to, in seconds) */
  const HOME_DIR = `../lessons/${CODE}/`;
  const isUrl = s => /^https?:\/\//i.test(String(s));
  const AUDIO_URL = isUrl(L.assets.audio) ? L.assets.audio : HOME_DIR + L.assets.audio;
  const imgSrc = src => (isUrl(src) ? src : HOME_DIR + src);
  const shotUrl = src => { const name = String(src).replace(/^.*\//, ''), base = (L.assets && L.assets.shots) || 'shots/'; return (isUrl(base) ? base : HOME_DIR + base) + name; };
  const audio = new Audio(); audio.preload = 'auto';
  let cur = null;                                              // what is on screen: {sc, revealNodes, spans, hasAudio, autoplay, over, armed, ui, slide, gate}
  let gateEl = null;                                           // the "answer every question" message of the screen on show
  let voiceReady = false, voiceLoad = null, tick = null;
  function loadVoice() {                                       // the whole voice is fetched once and kept as a file in memory: playing from any second works on any server
    if (voiceLoad) return voiceLoad;
    voiceLoad = (async () => {
      try {
        const r = await fetch(AUDIO_URL);
        if (!r.ok) throw new Error('voice ' + r.status);
        audio.src = URL.createObjectURL(await r.blob());
      } catch (e) { audio.src = AUDIO_URL; }                   // it could not be fetched as a file: let the player stream it instead
      await new Promise(done => {
        if (audio.readyState >= 1) return done();
        audio.addEventListener('loadedmetadata', done, { once: true }); audio.addEventListener('error', done, { once: true }); setTimeout(done, 10000);
      });
      voiceReady = audio.readyState >= 1;
    })();
    return voiceLoad;
  }
  if (meta.audio) loadVoice();
  Reader.init({ base: window.BASE || '../', audio, voiceOn: () => !!(cur && cur.hasAudio && !cur.over) });     // the in-page reader (pages, books, pictures); the voice keeps playing while it is open
  let capsOn = read(localStorage, 'slt-caps') !== false;

  const fmt = n => (typeof n === 'number' ? n.toLocaleString('en-TZ', { maximumFractionDigits: 2 }) : String(n));
  const shownText = item => (typeof item === 'string' ? item : item[0]);
  const announce = text => { const a = $('#announce'); a.textContent = ''; setTimeout(() => { a.textContent = text; }, 40); };
  const calm = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pos = () => HERE;                                      // the screen on show (-1 = start screen)

  /* ---------- where the learner may go
     First run: Back is always allowed (earlier screens are read-only); a screen is open only if it has been reached, and Next stays locked
     until the questions on the screen are done, so a gate can never be skipped. Review: every screen is open. */
  const locked = sc => !REVIEW && !resolved(sc);
  const reachable = j => j === -1 || REVIEW || j <= S.max;
  function goTo(j, opt) {
    if (!Number.isInteger(j) || j < -1 || j >= NS) return false;
    if (!reachable(j)) { announce('That screen opens when you finish the one before it.'); return false; }
    const i = pos();
    if (!REVIEW && j > i) for (let k = Math.max(i, 0); k < j; k++) if (!resolved(SCREENS[k])) return nudge(false);
    if (j === -1) { startScreen(opt); return true; }
    show(j, opt); return true;
  }
  function goBack() { const i = pos(); return i < 0 ? false : goTo(i - 1); }
  function goNext(fromTop) {
    const i = pos();
    if (i < 0) return startOrContinue();
    if (i >= NS - 1) return false;
    const sc = SCREENS[i];
    if (locked(sc)) return nudge(fromTop);
    if (!REVIEW && i === lastOf[sc.stage]) stageDone(sc.stage);
    show(i + 1); return true;
  }
  function startOrContinue() {
    if (REVIEW) return goTo(0);
    if (completed()) { announce('Choose "Review this lesson" or "Start this lesson again" to carry on.'); return false; }
    if (S.i >= 0 && S.max >= 0) show(S.i); else show(0);
    return true;
  }
  function nudge(fromTop) {                                    // Next is locked: say why, in words and on the page
    const sc = SCREENS[pos()];
    announce(cur && cur.hasAudio && !cur.over && cur.revealNodes.some(n => n.hidden) ? 'The questions appear when the voice stops. Answer them to continue.' : 'Answer every question to continue.');
    if (gateEl) {
      gateEl.classList.remove('nudge'); void gateEl.offsetWidth; gateEl.classList.add('nudge');
      if (fromTop) gateEl.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
    }
    return false;
  }
  function stageDone(stage) {
    if (REVIEW || S.stagesDone[stage]) return;
    S.stagesDone[stage] = true; save(); post('progress');
  }
  function enterReview(target) {                               // a finished lesson: look at it again, nothing is saved or sent
    if (!completed()) return false;
    stopAudio(); REVIEW = true; HERE = -1;
    if (typeof target === 'number') show(target); else startScreen();
    return true;
  }
  function restart() {                                         // a fresh attempt, as before
    stopAudio(); REVIEW = false; HERE = -1;
    S = fresh(); save();
    try { history.replaceState(null, '', location.pathname + '?l=' + encodeURIComponent(CODE)); } catch (e) { /* none */ }
    show(0);
  }
  function askRestart(host, back) {                            // asks first, on the page (no pop-up box)
    let box = host.querySelector('.confirm');
    if (box) { box.querySelector('button').focus(); return; }
    box = el('div', 'confirm'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Start this lesson again?');
    const msg = el('p', '', completed() ? 'Start this lesson again? This begins a new attempt with new answers. Your earlier results stay saved.' : 'Start this lesson again? Your answers in this attempt will be cleared.');
    msg.id = 'confirm-msg';
    const yes = el('button', 'btn primary small', 'Yes, start again'), no = el('button', 'btn ghost small', 'No, keep what I have');
    yes.type = 'button'; no.type = 'button'; yes.setAttribute('aria-describedby', 'confirm-msg');
    yes.addEventListener('click', restart);
    no.addEventListener('click', () => { box.remove(); if (back) back.focus(); });
    box.append(msg, yes, no); host.append(box); yes.focus();
  }

  /* ---------- the top bar, the screens list and the stage chips */
  const rail = $('#rail'), railItems = [];
  function railButton(j, label, n) {
    const b = el('button', 'ritem'); b.type = 'button';
    const st = el('span', 'ri-s'), sr = el('span', 'sr');
    b.append(el('span', 'ri-n', n === '' ? '' : String(n)), el('span', 'ri-t', label), st, sr);
    b.addEventListener('click', () => { goTo(j); closeRail(false); });
    railItems.push({ j, b, st, sr });
    return b;
  }
  function buildRail() {
    rail.replaceChildren(); railItems.length = 0;
    rail.append(el('p', 'rail-title', 'Lesson screens'));
    const ol = el('ol'), first = el('li'); first.append(railButton(-1, 'About this lesson', '')); ol.append(first);
    L.stages.forEach(st => {
      const li = el('li'), sub = el('ol');
      li.append(el('span', 'rstage', `${st.name} · ${st.minutes} min`));
      SCREENS.forEach((sc, j) => { if (sc.stage !== st.id) return; const x = el('li'); x.append(railButton(j, screenName(sc), j + 1)); sub.append(x); });
      li.append(sub); ol.append(li);
    });
    rail.append(ol);
  }
  function keepInView(b) {                                     // scroll the list itself (not the page) so the current screen shows
    if (!rail.getClientRects().length) return;
    const r = rail.getBoundingClientRect(), x = b.getBoundingClientRect();
    if (x.top < r.top + 36) rail.scrollTop -= (r.top + 36 - x.top);
    else if (x.bottom > r.bottom - 12) rail.scrollTop += (x.bottom - r.bottom + 12);
  }
  function markRail(i) {
    let here = null;
    railItems.forEach(it => {
      const ok = reachable(it.j), now = it.j === i, passed = !now && it.j >= 0 && (REVIEW || it.j < S.max);
      it.b.classList.toggle('now', now); it.b.classList.toggle('lock', !ok);
      if (now) it.b.setAttribute('aria-current', 'step'); else it.b.removeAttribute('aria-current');
      if (ok) it.b.removeAttribute('aria-disabled'); else it.b.setAttribute('aria-disabled', 'true');
      it.st.innerHTML = !ok ? K.ICON.lock : passed ? K.ICON.check : '';
      it.sr.textContent = now ? ', you are here' : !ok ? ', opens after you finish the screen before it' : passed ? ', finished' : '';
      it.b.tabIndex = -1;
      if (now) here = it.b;
    });
    if (!here) here = railItems[0].b;
    here.tabIndex = 0; keepInView(here);
  }
  rail.addEventListener('keydown', e => {                      // Up, Down, Home and End move through the list
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const list = railItems.filter(it => !it.b.hasAttribute('aria-disabled')).map(it => it.b), at = list.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
    railItems.forEach(it => { it.b.tabIndex = -1; }); list[to].tabIndex = 0; list[to].focus(); keepInView(list[to]);
  });
  const railBtn = $('#here');                                  // on a phone the list opens from the top bar
  /* On a wide screen the list stays out of the way: it slides in when the cursor touches the left edge (or the tab there) and
     slides out when the cursor leaves. A click, a tap or the keyboard "pins" it open until the learner picks a screen, presses Escape or clicks elsewhere. */
  const wide = window.matchMedia ? matchMedia('(min-width:1000px)') : { matches: false, addEventListener() {} };
  const edge = el('div', 'rail-edge'), tab = el('button', 'rail-tab');
  tab.type = 'button'; tab.setAttribute('aria-controls', 'rail'); tab.setAttribute('aria-expanded', 'false');
  tab.append(el('span', 'rt-t', 'Lesson screens')); edge.setAttribute('aria-hidden', 'true');
  rail.before(edge, tab);
  let pinned = false, wait = 0;
  const isOpen = () => rail.classList.contains('open');
  function setRail(on, focus) {
    clearTimeout(wait);
    rail.classList.toggle('open', on); railBtn.setAttribute('aria-expanded', String(on)); tab.setAttribute('aria-expanded', String(on));
    if (!on) { pinned = false; return; }
    const t = railItems.find(it => it.b.tabIndex === 0); if (t) { keepInView(t.b); if (focus) t.b.focus(); }
  }
  const openRail = on => setRail(on, true);
  function closeRail(refocus) {
    if (!isOpen()) return;
    const inside = rail.contains(document.activeElement);
    setRail(false);
    if (refocus && inside) (wide.matches ? tab : railBtn).focus();
  }
  const later = (fn, ms) => { clearTimeout(wait); wait = setTimeout(fn, ms); };
  const byMouse = e => e.pointerType === 'mouse' && wide.matches;
  [edge, tab].forEach(n => {
    n.addEventListener('pointerenter', e => { if (!byMouse(e)) return; if (isOpen()) clearTimeout(wait); else later(() => setRail(true, false), 120); });
    n.addEventListener('pointerleave', e => {
      if (!byMouse(e) || (e.relatedTarget && rail.contains(e.relatedTarget))) return;
      if (!isOpen()) clearTimeout(wait); else if (!pinned) later(() => setRail(false), 350);
    });
  });
  rail.addEventListener('pointerenter', e => { if (byMouse(e)) clearTimeout(wait); });
  rail.addEventListener('pointerleave', e => { if (byMouse(e) && isOpen() && !pinned && !(e.relatedTarget && tab.contains(e.relatedTarget))) later(() => setRail(false), 350); });
  tab.addEventListener('click', () => { if (isOpen() && pinned) closeRail(false); else { setRail(true, true); pinned = true; } });
  railBtn.addEventListener('click', () => openRail(!isOpen()));
  document.addEventListener('pointerdown', e => { if (wide.matches && isOpen() && !rail.contains(e.target) && !tab.contains(e.target)) closeRail(false); });
  const leaves = e => { if (wide.matches && isOpen() && e.relatedTarget && !rail.contains(e.relatedTarget) && e.relatedTarget !== tab) closeRail(false); };
  rail.addEventListener('focusout', leaves); tab.addEventListener('focusout', leaves);
  wide.addEventListener('change', () => closeRail(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) { e.preventDefault(); closeRail(true); } });

  const setOff = (b, off) => b.setAttribute('aria-disabled', off ? 'true' : 'false');
  function syncNav(i) {                                        // the top bar buttons follow the same rules as the ones under the screen
    const sc = i >= 0 ? SCREENS[i] : null;
    setOff($('#tBack'), i < 0);
    setOff($('#tNext'), i < 0 ? !(REVIEW || !completed()) : !(i < NS - 1 && !locked(sc)));
  }
  $('#tBack').addEventListener('click', () => { goBack(); });
  $('#tNext').addEventListener('click', () => { goNext(true); });
  $('#again').addEventListener('click', () => askRestart($('#reviewbar .wrap'), $('#again')));

  function chrome(i) {
    const sc = i >= 0 ? SCREENS[i] : null;
    const title = `${L.subject} · ${L.title}`, where = (REVIEW ? 'Review · ' : '') + (i < 0 ? 'About this lesson' : `Screen ${i + 1} of ${NS}`);
    $('#ttl').textContent = title; $('#ttl2').textContent = title;
    $('#pos').textContent = where; $('#pos2').textContent = where;
    $('#person').textContent = me.name;
    const ul = $('#stages'); ul.hidden = L.stages.length < 2; ul.replaceChildren();
    L.stages.forEach(st => {
      const now = !!sc && sc.stage === st.id;
      const li = el('li', 'chip' + (now ? ' now' : REVIEW || S.stagesDone[st.id] ? ' done' : ''));
      li.append(st.name, el('small', '', st.minutes + ' min'));
      if (now) li.setAttribute('aria-current', 'step');
      ul.append(li);
    });
    $('#meter').hidden = false;
    $('#meterfill').style.width = (i < 0 ? 0 : Math.round(100 * i / Math.max(NS - 1, 1))) + '%';
    $('#reviewbar').hidden = !REVIEW;
    document.body.classList.toggle('is-review', REVIEW);
    markRail(i); syncNav(i);
  }

  const button = (cls, text, label, fn) => { const b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };
  /* The title takes the focus when a screen opens, so a screen reader starts there. The ring round it is drawn only after the keyboard has been used. */
  let keyboard = false;
  addEventListener('keydown', e => { if (e.key !== 'Escape') keyboard = true; }, true);
  addEventListener('pointerdown', () => { keyboard = false; }, true);
  const focusTitle = h => { h.tabIndex = -1; h.classList.toggle('quiet', !keyboard); h.focus({ preventScroll: true }); };
  const endStop = a => { const t = String(a).replace(/[.\s]+$/, ''); return /[?!]$/.test(t) ? t : t + '.'; };      // one full stop at the end, never two marks

  /* ---------- start screen */
  function startScreen(opt) {
    opt = opt || {};
    stopAudio(); cur = null; gateEl = null;
    HERE = -1;
    chrome(-1);
    const card = el('section', 'card screen start'); card.id = 'screen';
    if (L.lang && L.lang !== 'en') card.lang = L.lang;
    const h2 = el('h2', '', L.title);
    card.append(el('div', 'stagebanner', `${L.subject} · Form\u00a0One · Term\u00a0${L.term}, Week\u00a0${L.week}`), h2);      // no line break inside "Term 1" or "Week 2" on a phone
    const st = L.start || {};
    (st.intro && st.intro.length ? st.intro : [L.about]).forEach((t, i) => { const p = el('p'); if (i === 0 && /read by an AI/i.test(t)) p.append(el('b', '', t)); else p.append(t); card.append(p); });
    card.append(el('p', 'muted', `${NS - 1} screens · ${QS.length} questions`));
    if (st.bullets && st.bullets.length) { const need = el('div'); need.append(el('h3', '', 'Before you begin')); const ul = el('ul'); st.bullets.forEach(t => ul.append(el('li', '', t))); need.append(ul); card.append(need); }
    const voiced = !!meta.audio;                               // headphones are only needed when the lesson has a voice
    card.append(el('p', 'hint', voiced ? 'Use headphones in a quiet place. You can read along with the words on the screen.' : 'This lesson has no voice yet. Read each screen carefully, then answer the questions.'));

    if (REVIEW) {                                              // reviewing: start from the first screen, or go to the results
      const nav = el('div', 'nav');
      nav.append(button('btn ghost', 'See my results', null, () => goTo(NS - 1)), button('btn primary', 'Review from the first screen ›', 'Review from the first screen', () => goTo(0)));
      card.append(nav);
    } else if (completed()) {                                  // finished: review it (nothing new is sent) or begin a new attempt
      const choices = el('div', 'choices');
      const going = S.i >= 0 && S.max >= 0 && !S.finished;    // a new attempt was started and not finished
      if (going) {
        const c = el('div', 'choice main'); c.append(el('h3', '', 'Carry on with your new attempt'), el('p', '', 'You started this lesson again. Carry on where you stopped.'));
        c.append(button('btn primary', 'Continue where I stopped', null, () => show(S.i))); choices.append(c);
      }
      const rv = el('div', 'choice' + (going ? '' : ' main'));
      rv.append(el('h3', '', 'Review this lesson'), el('p', '', 'Review: your results are already saved. Look at every screen and try the questions again. Nothing new is sent.'));
      rv.append(button('btn ' + (going ? '' : 'primary'), 'Review this lesson ›', 'Review this lesson', () => enterReview(0)));
      const ag = el('div', 'choice'); ag.append(el('h3', '', 'Start this lesson again'), el('p', '', 'Begin a new attempt with new answers. Your results are sent again when you finish.'));
      const agb = button('btn ghost', 'Start this lesson again', null, () => askRestart(ag, agb)); ag.append(agb);
      choices.append(rv, ag); card.append(choices);
    } else {
      const nav = el('div', 'nav');
      if (S.i >= 0 && S.max >= 0) {
        const again = button('btn ghost', 'Start this lesson again', null, () => askRestart(nav, again));
        nav.append(again, button('btn primary', 'Continue where I stopped', null, () => show(S.i)));
      } else nav.append(el('span'), button('btn primary', 'Start the lesson', null, () => show(0)));
      card.append(nav);
    }
    main.replaceChildren(card);
    scrollTo(0, 0);
    if (opt.focus !== false) focusTitle(h2);
  }

  /* ---------- blocks (what the student sees) */
  function figure(f) {
    const fig = el('figure', 'b-fig');
    const img = el('img'); img.src = imgSrc(f.src); img.alt = f.alt || ''; img.loading = 'lazy'; img.decoding = 'async';
    fig.append(img);
    if (f.caption || f.credit) {
      const c = el('figcaption'); if (f.caption) c.append(rich(f.caption));
      if (f.credit) {
        const cr = el('span', 'credit');
        if (f.link) { const a = el('a', '', f.credit); a.href = f.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; Reader.link(a, { type: 'picture', src: img.src, alt: f.alt || '', caption: f.caption || '', credit: f.credit, url: f.link }); cr.append(a); }
        else cr.textContent = f.credit;
        c.append(cr);
      }
      fig.append(c);
    }
    return fig;
  }
  const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function factFile(facts, label) {
    const d = el('details'); d.append(el('summary', '', label || 'Fact file: use this if the page will not open'));
    const ul = el('ul'); facts.forEach(f => ul.append(el('li', '', f))); d.append(ul); return d;
  }
  /* The slide picture of a screen. The voice moves it on (steps carry the time each picture starts); the learner can also look at the
     earlier and later pictures of this screen, and enlarge the picture in the reader panel. */
  function slideNode(b) {
    const steps = b.steps || [], fig = el('figure', 'b-fig b-slide');
    const frame = el('div', 'slide-frame'), img = el('img'); img.decoding = 'async'; frame.append(img); fig.append(frame);
    const bar = el('div', 'slide-bar'), label = el('span', 'slide-n');
    let at = -1, voiceAt = -1;
    function set(k) {
      at = Math.max(0, Math.min(steps.length - 1, k)); const s = steps[at];
      img.src = shotUrl(s.src);
      img.alt = `Slide ${s.n} of ${b.of}. Its words are also in the text of this screen.`;
      label.textContent = `Slide ${s.n} of ${b.of}` + (steps.length > 1 ? ` · picture ${at + 1} of ${steps.length}` : '');
      prev.disabled = at === 0; later.disabled = at === steps.length - 1;
    }
    const prev = button('btn small ghost', '‹ Earlier', 'Earlier picture on this screen', () => set(at - 1));
    const later = button('btn small ghost', 'Later ›', 'Later picture on this screen', () => set(at + 1));
    const big = button('btn small ghost', 'Enlarge', 'Enlarge this picture', () => Reader.open({ type: 'picture', kindLabel: 'Slide', title: label.textContent, src: img.src, alt: img.alt, caption: 'The words of this slide are also in the text of the lesson screen.' }, big));
    if (steps.length > 1) { bar.classList.add('multi'); bar.append(label, prev, later, big); } else bar.append(label, big);
    fig.append(bar);
    frame.addEventListener('click', () => big.click());                                      // a tap on the picture opens the larger view too
    steps.forEach(s => { const im = new Image(); im.src = shotUrl(s.src); });               // the pictures are ready before they are needed
    set(cur && cur.autoplay ? 0 : steps.length - 1); voiceAt = at;
    if (cur) cur.slide = {
      follow(t) { let k = 0; for (let j = 0; j < steps.length; j++) if (t >= steps[j].t - 0.05) k = j; if (k !== voiceAt) { voiceAt = k; set(k); } },
      rest() { voiceAt = steps.length - 1; set(steps.length - 1); }
    };
    return fig;
  }
  /* A simulation (a page of our own in assets/sims/): a card in the lesson, and the simulation opens in the reader panel with the tasks beside or above it.
     The lesson, its voice and its answers carry on exactly where they were.
     b: {sim, title, intro, tasks[], tab?, kicker?, button?, note?, tasksLabel?}   tab = the tab of the simulation that opens first (its #tabs button's data-m). */
  function simNode(b) {
    const root = window.BASE || '../', url = root + 'assets/sims/' + b.sim + '.html' + (b.tab ? '#t=' + encodeURIComponent(b.tab) : '');
    const n = el('div', 'src sim');
    const img = el('img', 'sim-thumb'); img.src = root + 'assets/sims/' + b.sim + '.jpg'; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    img.addEventListener('error', () => { img.remove(); n.classList.add('nopic'); });
    const body = el('div', 'sim-body');
    body.append(el('div', 'meta', b.kicker || 'Try it yourself · Simulation'), el('h3', '', b.title));
    if (b.intro) { const p = el('p', 'sim-intro'); p.append(rich(b.intro)); body.append(p); }
    const go = el('button', 'btn primary small', b.button || 'Open the simulation'); go.type = 'button';
    go.addEventListener('click', () => Reader.open({ type: 'sim', kindLabel: 'Simulation', title: b.title, url, tasks: b.tasks, tasksLabel: b.tasksLabel }, go));
    body.append(go, el('p', 'hint', b.note || 'It opens inside the lesson. Press "Back to the lesson" when you have finished.'));
    n.append(img, body);
    return n;
  }
  function blockNode(b) {
    let n;
    switch (b.kind) {
      case 'text': n = el('p', 'b-text'); n.append(rich(b.text)); break;
      case 'points': case 'steps': {
        n = el(b.kind === 'points' ? 'ul' : 'ol', 'b-' + b.kind);
        b.items.forEach((t, i) => { const li = el('li'); li.append(rich(t)); const at = Array.isArray(b.at) ? b.at[i] : null; if (at !== null && at !== undefined) li.dataset.at = at; n.append(li); });
        break;
      }
      case 'formula': n = el('div', 'b-formula', b.text); break;
      case 'callout': n = el('div', 'b-callout ' + (b.tone || 'key')); if (b.title) n.append(el('b', '', b.title)); if (b.text) n.append(rich(b.text)); break;
      case 'scenario': n = el('div', 'b-scenario'); if (b.title) n.append(el('b', '', b.title)); n.append(rich(b.text));
        if (!/made up|made-up|invented|practice|hypothetical|imagine/i.test((b.title || '') + ' ' + (b.text || ''))) n.append(el('p', 'hint', 'This situation is made up for practice.'));
        break;
      case 'compare': {
        n = el('div', 'b-compare');
        ['left', 'right'].forEach(side => { const d = el('div'); d.append(el('h4', '', b[side].title)); const ul = el('ul'); b[side].items.forEach(t => { const li = el('li'); li.append(rich(t)); ul.append(li); }); d.append(ul); n.append(d); });
        break;
      }
      case 'cards': {
        n = el('div', 'b-cards');
        b.items.forEach((c, i) => { const d = el('div'); d.append(el('h4', '', c.title)); const p = el('p'); p.append(rich(c.text || '')); d.append(p); const at = Array.isArray(b.at) ? b.at[i] : null; if (at !== null && at !== undefined) d.dataset.at = at; n.append(d); });
        break;
      }
      case 'timeline': {
        n = el('ul', 'b-timeline');
        b.items.forEach((t, i) => { const li = el('li'); li.append(el('b', '', t.when + ' '), rich(t.text)); const at = Array.isArray(b.at) ? b.at[i] : null; if (at !== null && at !== undefined) li.dataset.at = at; n.append(li); });
        break;
      }
      case 'table': {
        n = el('div', 'b-table'); const t = el('table');
        if (b.caption) { const vis = el('div', 'tcap', b.caption); vis.setAttribute('aria-hidden', 'true'); n.append(vis); t.append(el('caption', 'sr', b.caption)); }
        const hr = el('tr'); b.head.forEach(h => { const th = el('th', '', h); th.scope = 'col'; hr.append(th); }); const th = el('thead'); th.append(hr); t.append(th);
        const tb = el('tbody'); b.rows.forEach(r => { const tr = el('tr'); r.forEach(c => { const td = el('td'); td.append(rich(c)); tr.append(td); }); tb.append(tr); }); t.append(tb);
        const scroller = el('div', 'tscroll'); scroller.tabIndex = 0; scroller.setAttribute('role', 'region'); scroller.setAttribute('aria-label', b.caption || 'Table'); scroller.append(t); n.append(scroller);
        const swipe = el('p', 'swipe hint', 'Swipe sideways to see every column ›'); swipe.hidden = true; n.append(swipe);
        const wide = () => { swipe.hidden = !(scroller.scrollWidth > scroller.clientWidth + 2); };
        if (window.ResizeObserver) { const ro = new ResizeObserver(wide); ro.observe(scroller); ro.observe(t); } else requestAnimationFrame(wide);
        break;
      }
      case 'slide': n = slideNode(b); break;
      case 'figure': n = figure(b); break;
      case 'gallery': n = el('div', 'b-gallery'); b.items.forEach(f => n.append(figure(f))); break;
      case 'video': n = Reader.videoNode(b); break;
      case 'clip': n = Reader.clipNode(b); break;
      case 'sim': n = simNode(b); break;
      case 'link': {
        n = el('div', 'src'); n.append(el('div', 'meta', [b.outlet, b.date].filter(Boolean).join(' · ')), el('h3', '', b.title));
        const a = el('a', 'btn small', 'Open it here'); a.href = b.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; Reader.link(a, { type: 'article', kindLabel: b.kindLabel, url: b.url, title: b.title, outlet: b.outlet, date: b.date, look: b.look, facts: b.facts }); n.append(a);
        if (b.look) { const look = el('div', 'look'); look.append(el('b', '', 'Find: '), rich(b.look)); n.append(look); }
        if (b.facts && b.facts.length) n.append(factFile(b.facts));
        break;
      }
      case 'book': {
        n = el('div', 'src book'); n.append(el('div', 'meta', b.meta || 'Textbook'), el('h3', '', b.title), el('p', '', b.where || ''));
        if (b.url) { const a = el('a', 'btn small', 'Read it online'); a.href = b.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; Reader.link(a, { type: 'book', url: b.url, title: b.title, where: b.where, look: b.look, facts: b.facts, factsLabel: 'No book with you? Use this fact file' }); n.append(a); }
        if (b.look) { const look = el('div', 'look'); look.append(el('b', '', 'Find: '), rich(b.look)); n.append(look); }
        if (b.facts && b.facts.length) n.append(factFile(b.facts, 'No book with you? Use this fact file'));
        break;
      }
      default: n = el('p', 'hint', '');
    }
    if (b.at !== undefined && !Array.isArray(b.at)) n.dataset.at = b.at;
    return n;
  }

  /* ---------- marking */
  function parseNum(s) {
    if (typeof s === 'number') return s;
    const t = String(s).toLowerCase().replace(/[,\s%]/g, '').replace(/\u2212/g, '-');
    const n = Number(t);
    return t !== '' && isFinite(n) ? n : null;
  }
  const numeral = s => { const x = String(s).replace(/[\u2212\u2013\u2014]/g, '-').replace(/\s+/g, ''); return /^[+-]?\d+$/.test(x) ? Number(x) : NaN; };
  const junk = s => { const t = String(s).trim(); if (/\d/.test(t)) return false; const w = t.replace(/[^\p{L}]/gu, ''); return w.length < 3 || /^(.)\1*$/u.test(w) || !/[aeiouy]/i.test(w) || /^(asdf|qwer|zxcv|hjkl|sdfg|test)/i.test(w); };      // nothing written, or keys pressed at random
  function mark(q, v) {
    let ok = false, score = 0, max = 1;
    switch (q.kind) {
      case 'choice': ok = v === q.a; break;
      case 'multi': ok = [...q.a].sort().join() === [...v].sort().join(); break;
      case 'number': { const n = parseNum(v); ok = n !== null && Math.abs(n - q.a) <= (q.tol || 0) + 1e-9; break; }
      case 'text': { try { ok = new RegExp(q.a, 'i').test(String(v).trim().replace(/\s+/g, ' ')); } catch (e) { ok = false; } break; }
      case 'order': ok = v.length === q.items.length && v.every((x, i) => x === q.items[i]); break;
      case 'match': { const right = q.pairs.filter((p, i) => v[i] === p[1]).length; max = q.pairs.length; score = right; ok = right === max; break; }
      case 'coord': ok = !!q.a && Array.isArray(v) && numeral(v[0]) === q.a[0] && numeral(v[1]) === q.a[1]; break;
      default: break;
    }
    if (q.kind !== 'match') score = ok ? 1 : 0;
    return { ok, score, max };
  }
  const keyed = q => q.a !== undefined || q.kind === 'order' || q.kind === 'match';       // the question has a right answer to compare with
  function answerText(q) {
    switch (q.kind) {
      case 'choice': return String(q.options[q.a]);
      case 'multi': return q.a.map(i => q.options[i]).join(' · ');
      case 'number': return fmt(q.a) + (q.unit ? ' ' + q.unit : '');
      case 'text': return q.eg;
      case 'order': return q.items.join(' → ');
      case 'match': return q.pairs.map(p => `${p[0]} → ${p[1]}`).join('; ');
      case 'coord': return !q.a ? '' : q.variant === 'pair' ? `column ${q.a[0]}, row ${q.a[1]}` : `(${q.a[0]}, ${q.a[1]})`;
      default: return q.model || '';
    }
  }
  function valueText(q, v) {
    if (v === null || v === undefined) return '';
    switch (q.kind) {
      case 'choice': return String(q.options[v]);
      case 'multi': return v.map(i => q.options[i]).join(' · ');
      case 'order': return v.join(' → ');
      case 'match': return q.pairs.map((p, i) => `${p[0]} → ${v[i] || '?'}`).join('; ');
      case 'coord': return Array.isArray(v) ? (q.variant === 'pair' ? `column ${v[0]}, row ${v[1]}` : `(${v[0]}, ${v[1]})`) : '';
      default: return String(v);
    }
  }

  /* ---------- one question
     'run' (first run): answers are saved. 'review' (finished lesson): the saved answer, the right answer and the reason are shown, the
     question may be tried again as practice, and nothing is saved or sent. */
  function questionNode(item, refresh, view) {
    const q = item.q;
    if (view === 'review') return recapNode(q);
    const wrap = el('section', 'q ' + q.mode); wrap.dataset.qid = q.id;
    liveQuestion(wrap, q, S.ans[q.id] || (S.ans[q.id] = { done: false, tries: 0 }), refresh, { persist: true });
    return wrap;
  }
  function makeControl(q, onInput) {
    switch (q.kind) {
      case 'choice': case 'multi': return choiceControl(q, q.kind === 'multi', onInput);
      case 'number': case 'text': return textControl(q, onInput);
      case 'order': return orderControl(q, onInput);
      case 'match': return matchControl(q, onInput);
      case 'coord': return coordControl(q, onInput);
      case 'write': return writeControl(q, onInput);
      default: return openControl(q, onInput);
    }
  }
  function sayInto(fb, q, cls, label, text, readAgain) {
    fb.replaceChildren();
    const d = el('div', 'fb ' + cls); if (label) d.append(el('b', '', label + ' '));
    if (text) d.append(rich(text));
    if (readAgain && q.review && SBY[q.review] !== undefined) {
      const r = el('button', 'btn small ghost', 'Read again: ' + screenName(SCREENS[SBY[q.review]])); r.type = 'button'; r.style.marginLeft = '8px';
      r.addEventListener('click', () => goTo(SBY[q.review])); d.append(document.createElement('br'), r);
    }
    fb.append(d);
  }
  /* ---------- the retry rule (24 Dec 2026): the rule, sentences, timings and saved fields that are agreed for both lesson sites
     A question that the player marks itself (choice, multi, number, text, order, match, coordinates: in a check, an "apply it" or the mastery check), on a first run, has to be
     answered right before the lesson goes on. A round is up to 3 tries at the question. The third miss does not finish it: the learner is sent back to the explanation
     (backTarget), and after 10 seconds the question comes back with 3 new tries (as another version of the question where the old page had one: legacy.js makes the versions the
     old page's way; without one the same question comes back). After two trips back the answer is shown on the card and still has to be chosen or typed, so a wrong key can never
     trap anyone. Kept in st (so a reload, or a trip to another screen, loses nothing): tries (in this round), total (all tries), rounds (trips back), redo and redoAt (sent back, and when),
     t1 (the very first try: score, max, ok, val: the answer stays on this device), wrong (this round's wrong answers). What is recorded does not change: first / second / shown (right in
     a later round = "shown": it needed the explanation again), and a mastery-check question gets the score of its first try. A practice try in a finished lesson, predictions, reflections
     and written answers keep their own rules. */
  const RETRY = { tries: 3, wait: 10, auto: 2500, guided: 2, tap: 600 };    // tries in a round; seconds before a question that was sent back may be tried again; ms before the player goes back to the explanation by itself; trips back after which the answer is shown; ms in which the same answer twice counts as one try
  const RETRY_MODES = new Set(['check', 'apply', 'quiz']), RETRY_KINDS = new Set(['choice', 'multi', 'number', 'text', 'order', 'match', 'coord']);
  const retryOn = q => RETRY_MODES.has(q.mode) && RETRY_KINDS.has(q.kind) && keyed(q);
  const hardQ = (q, o) => !!o.persist && !o.practice && !REVIEW && retryOn(q);       // the retry rule applies: a first run, and a question the page marks
  const waitS = () => RETRY.wait * pace();                                             // pace is 1 except in tests (window.PACE)
  function backTarget(x) {                                     // x: {q, i}. The screen that explains the answer: the question's own review link (this screen or an earlier one), else the nearest screen at or before it that has content
    const r = SBY[x.q.review];
    if (r !== undefined && r <= x.i) return r;
    for (let k = x.i; k >= 0; k--) if ((SCREENS[k].blocks || []).length) return k;
    for (let k = x.i; k >= 0; k--) if ((SCREENS[k].narration || []).length) return k;
    return x.i;
  }
  const shorten = (t, n) => { const s = String(t || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const cut = s.slice(0, n), sp = cut.lastIndexOf(' '); return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-\u2013]+$/, '') + '\u2026'; };
  const focusFirst = node => { const f = node.querySelector('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),.chipbtn:not([disabled])'); if (f) f.focus(); };
  const sentBack = id => { const a = S.ans[id]; return !!a && a.redo === true && !a.done; };            // the learner was sent back from this question and it still waits to be tried again
  const owing = i => (REVIEW ? null : QS.find(x => x.i !== i && retryOn(x.q) && sentBack(x.q.id) && backTarget(x) === i) || null);       // the question (if any) that sent the learner back to screen i
  const firstVal = (q, a) => (q.mode === 'quiz' && a && a.t1 && a.t1.val !== undefined ? a.t1.val : a && a.val);        // a mastery-check question counts the first try, so the first answer is the one that belongs to its result
  function versionOf(q, w) {                                   // the version of a question for round w: the question itself in round 0, then another version when the old page had one
    if (!w || !q.alt || !q.alt.length) return q;
    const it = QBY[q.id];
    return Legacy.version(q, w, it && it.sc.cp || q.id, it ? Math.max(0, it.sc.questions.findIndex(x => x.id === q.id)) : 0);
  }
  const shownVersion = (q, st) => (st && st.rounds ? versionOf(q, st.rounds) : q);        // the version a saved answer was given to
  function markGuided(q, v) {                                  // the round with the answer on show: a text answer that is the shown answer (or the first part of it) counts too, so a pattern that is too strict can never trap a learner
    const m = mark(q, v);
    if (m.ok || q.kind !== 'text') return m;
    const n = s => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim(), t = n(v), a = n(q.eg || '');
    return t && a && (t === a || (a.startsWith(t) && /^\s*[:=,;\u2013\u2014-]/.test(a.slice(t.length)))) ? { ok: true, score: 1, max: 1 } : m;
  }
  function backBanner(x, hasAudio) {                           // under the heading of the screen that a missed question sent the learner back to: what happened, and the way back to the question
    const st = S.ans[x.q.id] || {}, missed = versionOf(x.q, Math.max(0, (st.rounds || 1) - 1));        // the version that was missed: the one the waiting card shows
    const b = el('section', 'retry-banner'); b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'A question is waiting for you');
    b.append(el('p', '', `You are here again because of a question you missed: "${shorten(missed.prompt, 90)}". Read this part again${hasAudio ? ', or press Play to hear it' : ''}. When you are ready, go back to your question.`));
    b.append(button('btn primary small', 'Back to my question', null, () => goTo(x.i, { toQuestion: x.q.id })));
    return b;
  }

  function liveQuestion(wrap, q0, st, refresh, o) {            // o: {persist, practice, again, back}
    const rule = hardQ(q0, o), item = QBY[q0.id], round = rule ? st.rounds || 0 : 0, sent = rule && !!st.redo && !st.done;
    const q = rule ? versionOf(q0, sent ? Math.max(0, round - 1) : round) : q0;       // the version on show (while the learner is sent back: the one that was missed, as the banner says; the next version comes with the button)
    const aim = rule ? backTarget(item) : -1, own = aim === item.i, aimName = rule ? screenName(SCREENS[aim]) : '';
    const mode = o.practice && q.mode === 'quiz' ? 'check' : q.mode;
    const ended = !!wrap.__ended, fresh = !!wrap.__fresh; wrap.__ended = wrap.__fresh = false;      // set by rebuild: this card is the one after the third miss / after "Try the question again"
    wrap.__q = q;                                              // for the tests: the version of the question that is on show
    wrap.append(el('div', 'qn', q.label || MODE_LABEL[q.mode] || ''));
    if (o.practice) wrap.append(el('div', 'practice-tag', 'Practice: this try is not saved'));
    const prompt = el('p', 'prompt'); prompt.append(rich(q.prompt)); wrap.append(prompt);
    const fb = el('div'); fb.setAttribute('aria-live', 'polite');
    const say = (cls, label, text, readAgain) => sayInto(fb, q, cls, label, text, readAgain);
    let tick = 0, auto = 0, tapped = 0, lastTry = '';          // the timers of this card; tapped, lastTry: when and what the last try was
    const halt = () => { clearInterval(tick); clearTimeout(auto); tick = auto = 0; };
    const secs = () => Math.max(0, Math.min(waitS(), Math.ceil(((st.redoAt || 0) + waitS() * 1000 - Date.now()) / 1000)));      // seconds until the question may be tried again
    function rebuild(endedNow, freshNow) {                     // the same card again, from the saved state: sent back, or a new round (as the next version of the question where there is one)
      halt();
      const ctx = wrap.querySelector(':scope > .qctx');
      wrap.__ended = !!endedNow; wrap.__fresh = !!freshNow; wrap.replaceChildren();
      liveQuestion(wrap, q0, st, refresh, o);
      if (ctx) { const nq = wrap.__q; if (nq.context) ctx.textContent = nq.context; wrap.prepend(ctx); }
    }

    if (sent) {                                                // sent back to the explanation: the card says so, and offers the question again after a wait
      let phase = ended ? 'sending' : 'redo';                  // 'sending': the third miss has just happened (the message, then the trip by itself); 'redo': wait, then try again
      const rrow = el('div', 'row retry-row');
      wrap.append(fb, rrow);
      const goThere = () => {                                  // to the explanation: another screen, or up to the top of this one
        clearTimeout(auto); phase = 'redo';
        if (own) {
          draw(); scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
          const h = $('#screen h2'); if (h) focusTitle(h);
        } else if (!goTo(aim, { voice: true })) draw();
      };
      const reopen = () => {                                   // "Try the question again": a new round
        if (!st.redo || secs() > 0) return;
        Object.assign(st, { redo: false, tries: 0, wrong: [] }); save();
        rebuild(false, true);
      };
      function draw() {
        halt(); rrow.replaceChildren();
        if (phase === 'sending') {                             // the third try has just been missed: say so, then go back by itself
          say('show', 'That was your third try.', `Let's go back to "${aimName}" and look at it again. Then you can try this question again.`);
          announce(`That was your third try. Let's go back to "${aimName}" and look at it again.`);
          const go = button('btn primary small', 'Go there now', null, goThere); rrow.append(go); go.focus();
          auto = setTimeout(() => { if (phase === 'sending' && st.redo && !st.done && wrap.isConnected && HERE === item.i) goThere(); }, RETRY.auto * pace());
          return;
        }
        say('show', 'Read or listen to ' + (own ? 'the explanation above' : `"${aimName}"`) + ' again.', 'Then try the question again.');
        const go = button('btn primary', 'Try the question again', null, reopen), note = el('span', 'retry-count');
        note.setAttribute('aria-hidden', 'true'); rrow.append(go, note);                 // the count is for the eyes; a screen reader is told once, when the wait is over
        if (!own) rrow.append(button('btn small ghost', 'Read again: ' + aimName, null, () => goTo(aim)));
        const waited = secs() > 0;
        const paint = () => {
          const s = secs(); go.disabled = s > 0;
          if (s > 0) { note.textContent = 'You can try again in ' + s + ' s'; return; }
          clearInterval(tick);
          if (waited) { note.textContent = 'You can try again now'; announce('You can try again now'); }
        };
        paint(); if (waited) tick = setInterval(() => { if (!wrap.isConnected) clearInterval(tick); else paint(); }, 250);
      }
      draw();
      return;
    }

    const bar = el('div', 'row');
    const submit = el('button', 'btn primary', q.kind === 'open' ? 'Show the model answer, then mark myself' : mode === 'predict' ? 'Lock in my prediction' : mode === 'quiz' || mode === 'write' ? 'Save my answer' : mode === 'reflect' ? 'Save' : 'Check my answer');
    submit.type = 'button'; submit.disabled = true;
    let ctl;
    const onInput = () => { submit.disabled = st.done || ctl.get() === null; };
    ctl = makeControl(q, onInput);
    wrap.append(ctl.node, bar, fb); bar.append(submit);

    function finish(res, score, max, ok) {
      Object.assign(st, { done: true, res, score, max, ok, redo: false });
      if (o.persist) { save(); if (LEG) legacyAnswered(q0); }
      halt(); ctl.lock(); submit.hidden = true; final(); refresh();
      if (o.practice) practiceButtons();
    }
    function final() {
      if (q.kind === 'write') { ctl.showModel(q); say('saved', 'Saved.', 'Compare your answer with the model answer. What could you add to yours?'); return; }
      if (q.kind === 'open') { ctl.showModel(st, q, true); }
      const res = st.res;
      if (rule && st.ok === true) say('ok', st.rounds > 0 ? 'Correct. Now you have it.' : res === 'second' || st.total > 1 ? 'Correct this time.' : 'Correct.', mode === 'quiz' ? '' : q.why);     // right, under the retry rule
      else if (mode === 'predict') say('saved', 'Locked in.', 'You will test it against the evidence soon.');
      else if (mode === 'reflect') say('saved', 'Thank you.', REFLECT_THANKS);
      else if (mode === 'quiz') say('saved', 'Answer saved.', q.kind === 'open' ? `You gave yourself ${st.score} of ${st.max}.` : '');
      else if (q.kind === 'open') say('saved', `You gave yourself ${st.score} of ${st.max}.`, q.why || '');
      else if (res === 'first') say('ok', 'Correct.', q.why);
      else if (res === 'second') say('ok', 'Correct this time.', q.why);
      else say('show', 'The answer is: ' + endStop(answerText(q)), q.why, true);
      if ((mode === 'check' || mode === 'apply') && q.kind !== 'open') ctl.reveal(q, rule ? true : res !== 'shown');
    }
    function practiceButtons() {
      bar.append(button('btn small ghost', 'Try again', null, o.again), button('btn small ghost', 'Show the saved answer', null, o.back));
    }

    /* the retry rule: what to tell the learner, and what a try does */
    const left = () => RETRY.tries - (st.tries || 0);
    const guided = () => rule && (st.rounds || 0) >= RETRY.guided;      // the safety net: from the third round the answer is on the card, and there is no limit
    const HOW = { choice: 'Choose it to carry on.', multi: 'Tick them to carry on.', number: 'Type it to carry on.', text: 'Type it to carry on.', coord: 'Type them to carry on.', order: 'Put the items in that order to carry on.', match: 'Match them like that to carry on.' };
    const guide = lead => { say('show', lead + 'The answer is: ' + endStop(answerText(q)), [q.why, HOW[q.kind]].filter(Boolean).join(' ')); ctl.reveal(q, true); };
    const missNote = () => {                                   // after a miss: how many tries are left (and the hint, except in the mastery check)
      if (guided()) return guide('Not quite. ');
      say('hint', 'Not quite.', 'Try again. You have ' + left() + (left() === 1 ? ' try' : ' tries') + ' left.' + (mode !== 'quiz' && q.hint ? ' Hint: ' + q.hint : ''));
    };
    function attempt(v, m) {                                   // one try
      const n = (st.tries || 0) + 1;
      if (!st.t1 && !st.total && !st.tries) st.t1 = { score: m.score, max: m.max, ok: m.ok, val: v };     // the very first try ever: in the mastery check it alone sets the score
      st.total = (st.total || st.tries || 0) + 1; st.tries = n;
      if (m.ok) return won(n, m);
      st.wrong = (st.wrong || []).concat([v]);
      ctl.miss(v);
      if (!guided() && n >= RETRY.tries) return sendBack();
      missNote(); save(); onInput();
      if (document.activeElement === submit) focusFirst(ctl.node);
    }
    function won(n, m) {                                       // the right answer, and how it is recorded (the words and the fields are the old ones)
      const t = st.t1 || m;
      if (mode === 'quiz') return finish(t.ok ? 'right' : t.score > 0 ? 'partial' : 'wrong', t.score, t.max, true);      // the first try sets the score
      if ((st.rounds || 0) > 0) return finish('shown', 0, 1, true);                                                      // right, but only after the explanation again
      return finish(n === 1 ? 'first' : 'second', n === 1 ? 1 : 0.5, 1, true);
    }
    function sendBack() {                                      // the third miss: the question is not finished; back to the explanation, then the question again
      Object.assign(st, { redo: true, redoAt: Date.now(), rounds: (st.rounds || 0) + 1 }); save();
      rebuild(true);
    }

    submit.addEventListener('click', () => {
      const v = ctl.get(); if (v === null || st.done) return;
      if (rule && (st.redo || (Date.now() - tapped < RETRY.tap && JSON.stringify(v) === lastTry))) return;       // sent back: nothing to check. The same answer twice in a moment is a double tap: one try.
      st.val = v;
      if (q.kind === 'write') { if (junk(v)) { say('hint', 'Write a real answer.', 'Use a few words of your own, then save.'); return; } return finish('saved', 0, 0, null); }
      if (q.kind === 'open') {
        if (!ctl.modelShown()) { ctl.showModel(st, q, false, (score) => finish('saved', score, q.marks || 1, null), o.practice ? 'Done' : 'Save my marks'); submit.hidden = true; if (o.persist) save(); return; }
        return;
      }
      if (rule) { tapped = Date.now(); lastTry = JSON.stringify(v); return attempt(v, guided() ? markGuided(q, v) : mark(q, v)); }
      const m = mark(q, v);
      if (mode === 'predict') return finish('saved', 0, 0, keyed(q) ? m.ok : null);
      if (mode === 'reflect') return finish('saved', 0, 0, null);
      if (mode === 'quiz') return finish(m.ok ? 'right' : m.score > 0 ? 'partial' : 'wrong', m.score, m.max, m.ok);
      st.tries++;
      if (m.ok) return finish(st.tries === 1 ? 'first' : 'second', st.tries === 1 ? 1 : 0.5, 1, true);
      if (st.tries === 1 && q.hint) { say('hint', 'Not quite.', 'Hint: ' + q.hint + ' Try again.'); ctl.miss(v); if (o.persist) save(); onInput(); return; }
      finish('shown', 0, 1, false);
    });

    if (st.done) { ctl.set(st.val); ctl.lock(); submit.hidden = true; final(); }
    else if (rule && (guided() || st.tries > 0)) {             // in the middle of a round (also after a reload): this round's wrong options are struck out again
      if (q.kind === 'choice') (st.wrong || []).forEach(w => ctl.miss(w));
      if (st.tries > 0) missNote(); else guide('');
      onInput();
      if (fresh) { announce(fb.textContent.trim().replace(/\s+/g, ' ')); focusFirst(ctl.node); }       // "Try the question again" was pressed in the round that shows the answer
    }
    else if (rule && fresh) { say('saved', 'You have ' + RETRY.tries + ' tries.', ''); announce('You have ' + RETRY.tries + ' tries.'); onInput(); focusFirst(ctl.node); }       // "Try the question again" was pressed: a new round
    else if (st.val !== undefined && st.tries === 0 && q.kind === 'open') { ctl.set(st.val); onInput(); }
    else if (!rule && st.tries === 1 && q.hint) { say('hint', 'Not quite.', 'Hint: ' + q.hint + ' Try again.'); onInput(); }
  }
  function recapNode(q) {                                      // review: the saved answer, the right answer and why, and a way to try again
    const wrap = el('section', 'q recap ' + q.mode);
    const canTry = q.mode !== 'predict' && q.mode !== 'reflect';
    const showSaved = () => { wrap.replaceChildren(); recap(wrap, q, canTry ? tryAgain : null); };
    const tryAgain = () => {
      wrap.replaceChildren();
      liveQuestion(wrap, q, { done: false, tries: 0 }, () => {}, {
        persist: false, practice: true, again: tryAgain,
        back: () => { showSaved(); const t = wrap.querySelector('.rq-actions button'); if (t) t.focus(); }
      });
      const first = wrap.querySelector('input:not([disabled]),textarea,select,.chipbtn'); if (first) first.focus();
    };
    showSaved();
    return wrap;
  }
  function recap(wrap, q0, tryFn) {
    const saved = S.finished ? S.ans[q0.id] : null;            // only this device's finished attempt has saved answers
    const st = saved && saved.done ? saved : null;
    const q = shownVersion(q0, st);                            // the version of the question that the saved answer was given to
    const val = st ? firstVal(q, st) : undefined, has = val !== undefined;      // the mastery check counts the first try, so that is the answer shown
    wrap.append(el('div', 'qn', q.label || MODE_LABEL[q.mode] || ''));
    const prompt = el('p', 'prompt'); prompt.append(rich(q.prompt)); wrap.append(prompt);
    const ctl = makeControl(q, () => {});
    if (has) ctl.set(val);
    ctl.lock();
    if (q.kind === 'open' && !has) ctl.node.querySelector('textarea').hidden = true;
    if (has || q.kind === 'choice' || q.kind === 'multi' || q.kind === 'open' || q.kind === 'write') wrap.append(ctl.node);
    const fb = el('div'); fb.setAttribute('aria-live', 'polite'); wrap.append(fb);
    if (q.mode === 'reflect') sayInto(fb, q, 'saved', st ? 'Thank you.' : 'No saved answer.', st ? REFLECT_THANKS : 'Your answer to this question is not on this device.');
    else if (q.mode === 'predict') {
      sayInto(fb, q, 'saved', 'What the evidence shows:', q.reveal || '');
      if (has && keyed(q)) { const ok = mark(q, st.val).ok; fb.firstChild.append(el('div', 'hint', ok ? 'Your prediction was supported by the evidence.' : 'The evidence did not support your prediction this time.')); }
      if (q.kind !== 'open') ctl.reveal(q, true);
    } else if (q.kind === 'write') {
      ctl.showModel(q); sayInto(fb, q, 'saved', st ? 'Saved.' : 'No saved answer.', 'Compare your answer with the model answer.');
    } else if (q.kind === 'open') {
      ctl.showModel(st || {}, q, true);
      sayInto(fb, q, 'saved', st ? `You gave yourself ${st.score} of ${st.max}.` : 'This is the model answer.', q.why || '');
    } else {
      const good = !!st && (st.res === 'first' || st.res === 'second' || st.res === 'right');
      if (good) sayInto(fb, q, 'ok', st.res === 'second' ? 'Correct this time.' : 'Correct.', q.why);
      else sayInto(fb, q, 'show', (st && st.res === 'shown' && st.ok === true ? 'You needed the explanation again for this one. ' : '') + (st && st.res === 'partial' ? `You scored ${st.score} of ${st.max}. ` : '') + 'The answer is: ' + endStop(answerText(q)), q.why, true);
      ctl.reveal(q, good);
    }
    if (tryFn) { const act = el('div', 'rq-actions'); act.append(button('btn small ghost', 'Try this question again', null, tryFn)); wrap.append(act); }
  }

  function choiceControl(q, multi, onInput) {
    const box = el('div', 'opts'), inputs = [];
    q.options.forEach((t, i) => {
      const lab = el('label', 'opt'), inp = el('input'), span = el('span');
      inp.type = multi ? 'checkbox' : 'radio'; inp.name = q.id; inp.value = i; span.append(rich(t));
      lab.append(inp, span); inputs.push([inp, lab]); box.append(lab);
      inp.addEventListener('change', () => { inputs.forEach(([x, l]) => l.classList.toggle('on', x.checked)); onInput(); });
    });
    return {
      node: box,
      get: () => { const v = inputs.filter(([x]) => x.checked).map(([x]) => +x.value); return multi ? (v.length ? v : null) : (v.length ? v[0] : null); },
      set: v => { const a = Array.isArray(v) ? v : [v]; inputs.forEach(([x, l]) => { x.checked = a.includes(+x.value); l.classList.toggle('on', x.checked); }); },
      lock: () => inputs.forEach(([x]) => { x.disabled = true; }),
      miss: v => { const a = Array.isArray(v) ? v : [v]; if (!multi) inputs.forEach(([x, l]) => { if (a.includes(+x.value)) { l.classList.add('wrong'); l.classList.remove('on'); x.checked = false; x.disabled = true; } }); else inputs.forEach(([x, l]) => { x.checked = false; l.classList.remove('on'); }); },
      reveal: (qq, good) => { const right = Array.isArray(qq.a) ? qq.a : [qq.a]; inputs.forEach(([x, l]) => { if (right.includes(+x.value)) l.classList.add('right'); else if (x.checked) l.classList.add('wrong'); }); }
    };
  }
  function textControl(q, onInput) {
    const row = el('div', 'numwrap'), inp = el('input'); inp.name = q.id;
    inp.type = 'text'; inp.autocomplete = 'off'; inp.autocapitalize = 'off'; inp.spellcheck = false;
    if (q.kind === 'number') { inp.inputMode = 'decimal'; inp.placeholder = 'Type a number'; } else inp.placeholder = 'Type your answer';
    inp.setAttribute('aria-label', q.prompt);
    row.append(inp); if (q.unit) row.append(el('span', '', q.unit));
    if (q.kind === 'text') row.style.maxWidth = '420px';
    inp.addEventListener('input', onInput);
    return { node: row, get: () => (inp.value.trim() ? inp.value.trim() : null), set: v => { inp.value = v === null || v === undefined ? '' : v; }, lock: () => { inp.disabled = true; }, miss: () => { inp.select(); }, reveal: () => {} };
  }
  function orderControl(q, onInput) {
    const node = el('div'), pool = el('div', 'pool'), picked = el('div', 'picked'), btns = new Map(), chosen = [];
    K.shuffle(q.items, me.code + q.id).forEach(t => {
      const b = el('button', 'chipbtn', t); b.type = 'button'; btns.set(t, b); pool.append(b);
      b.addEventListener('click', () => { chosen.push(t); b.disabled = true; draw(); onInput(); });
    });
    function draw() {
      picked.replaceChildren();
      if (!chosen.length) picked.append(el('span', 'hint', 'Tap the items in the right order. Tap one here to take it back.'));
      chosen.forEach(t => { const b = el('button', 'chipbtn', t); b.type = 'button'; b.addEventListener('click', () => { if (locked) return; chosen.splice(chosen.indexOf(t), 1); btns.get(t).disabled = false; draw(); onInput(); }); picked.append(b); });
    }
    let locked = false; draw();
    node.append(pool, picked);
    return {
      node, get: () => (chosen.length === q.items.length ? chosen.slice() : null),
      set: v => { chosen.length = 0; (v || []).forEach(t => { chosen.push(t); if (btns.get(t)) btns.get(t).disabled = true; }); draw(); },
      lock: () => { locked = true; btns.forEach(b => { b.disabled = true; }); },
      miss: () => { chosen.length = 0; btns.forEach(b => { b.disabled = false; }); draw(); }, reveal: () => {}
    };
  }
  function matchControl(q, onInput) {
    const node = el('div'), sels = [], rights = K.shuffle(q.pairs.map(p => p[1]), me.code + q.id);
    q.pairs.forEach((p, i) => {
      const row = el('div', 'matchrow'), sel = el('select'); sel.name = q.id + '-' + i;
      row.append(el('span', '', p[0]));
      const o0 = el('option', '', 'Choose ...'); o0.value = ''; sel.append(o0);
      rights.forEach(r => { const o = el('option', '', r); o.value = r; sel.append(o); });
      sel.setAttribute('aria-label', p[0]); sel.addEventListener('change', onInput); sels.push(sel); row.append(sel); node.append(row);
    });
    return {
      node, get: () => (sels.every(s => s.value) ? sels.map(s => s.value) : null),
      set: v => { (v || []).forEach((x, i) => { sels[i].value = x; }); }, lock: () => sels.forEach(s => { s.disabled = true; }),
      miss: () => {}, reveal: () => {}
    };
  }
  function coordControl(q, onInput) {                          // a pair of numbers: (x, y), or a column and a row
    const row = el('div', 'coord'), a = el('input'), b = el('input'), pair = q.variant === 'pair';
    [a, b].forEach((x, k) => { x.name = q.id + '-' + (k + 1); x.type = 'text'; x.autocomplete = 'off'; x.spellcheck = false; x.placeholder = pair ? (k ? 'row' : 'column') : (k ? 'y' : 'x'); x.setAttribute('aria-label', q.prompt + ' ' + x.placeholder); x.addEventListener('input', onInput); });
    if (pair) row.append(a, b); else row.append('(', a, ',', b, ')');
    return { node: row, get: () => (a.value.trim() && b.value.trim() ? [a.value.trim(), b.value.trim()] : null), set: v => { a.value = (v && v[0]) || ''; b.value = (v && v[1]) || ''; }, lock: () => { a.disabled = true; b.disabled = true; }, miss: () => { a.select(); }, reveal: () => {} };
  }
  function writeControl(q, onInput) {                          // a written answer that is saved, then compared with a model answer (it is not marked by the page)
    const node = el('div'), ta = el('textarea'), model = el('div'); ta.name = q.id; ta.rows = 4; ta.placeholder = 'Write your answer here ...'; ta.setAttribute('aria-label', q.prompt);
    ta.addEventListener('input', onInput); node.append(ta, model);
    return {
      node, get: () => (ta.value.trim() ? ta.value.trim() : null), set: v => { ta.value = v || ''; }, lock: () => { ta.disabled = true; }, miss: () => {}, reveal: () => {},
      showModel: qq => { model.replaceChildren(); if (qq.model) { const m = el('div', 'model'); m.append(el('b', '', 'A good answer could be: '), rich(qq.model)); model.append(m); } }
    };
  }
  function openControl(q, onInput) {
    const node = el('div'), ta = el('textarea'); ta.name = q.id; ta.rows = 5; ta.placeholder = 'Write your answer here ...'; ta.setAttribute('aria-label', q.prompt);
    const model = el('div'); let shown = false;
    ta.addEventListener('input', onInput); node.append(ta, model);
    return {
      node, get: () => (ta.value.trim().length >= 3 ? ta.value.trim() : null), set: v => { ta.value = v || ''; }, lock: () => { ta.disabled = true; }, miss: () => {}, reveal: () => {},
      modelShown: () => shown,
      showModel(st, qq, readonly, onSave, saveLabel) {
        shown = true; model.replaceChildren(); ta.disabled = true;
        const m = el('div', 'model'); m.append(el('b', '', 'Model answer: '), rich(qq.model)); model.append(m);
        const marks = el('div', 'marks'); marks.append(el('b', '', 'Mark your own answer. Tick each point you made:'));
        const boxes = qq.points.map((p, i) => { const lab = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.name = 'self-' + i; cb.checked = !!(st.self && st.self[i]); cb.disabled = readonly; lab.append(cb, el('span', '', p)); marks.append(lab); return cb; });
        model.append(marks);
        if (!readonly) { const b = el('button', 'btn primary', saveLabel || 'Save my marks'); b.type = 'button'; b.addEventListener('click', () => { st.self = boxes.map(c => c.checked); onSave(boxes.filter(c => c.checked).length); }); model.append(b); }
      }
    };
  }

  /* ---------- gating */
  function resolved(sc) {
    if (sc.type === 'ask') return (sc.questions || []).every(q => (S.ans[q.id] || {}).done);
    if (sc.type === 'revisit') return (sc.from || []).every(id => S.judged[id]);
    return true;
  }

  /* ---------- a screen */
  function show(i, opt) {                                      // opt: {focus: false (leave the focus), voice: true (start the voice on a screen read before), toQuestion: the id of a question to scroll to}
    opt = opt || {};
    stopAudio();
    const prevMax = S.max;
    if (LEG && !REVIEW && HERE === -1) legacyBegin();           // leaving the start screen = pressing Start, Continue or Restart on the old pages
    HERE = i;
    if (!REVIEW) { S.i = i; S.max = Math.max(S.max, i); save(); }
    const sc = SCREENS[i];
    chrome(i);
    if (sc.type === 'results') return results(sc);
    const sentFrom = (sc.questions || []).some(q => (S.ans[q.id] || {}).rounds);                // a question here has already sent the learner back to the explanation
    const replay = REVIEW || i < prevMax || (i === prevMax && (resolved(sc) || sentFrom));      // read before: the voice does not start by itself
    const card = el('section', 'card screen'); card.id = 'screen'; card.dataset.type = sc.type;
    if (L.lang && L.lang !== 'en') card.lang = L.lang;
    if (i === firstOf[sc.stage]) card.append(el('div', 'stagebanner', `${STAGE[sc.stage]} · ${STG[sc.stage].minutes} minutes`));
    const h2 = el('h2', '', sc.title); card.append(h2);
    const narr = (sc.narration || []).map(shownText);
    const hasAudio = !!meta.audio && !!T[sc.id] && narr.length > 0, autoplay = hasAudio && !replay;
    const owed = owing(i);                                     // a missed question sent the learner here: say so, and offer the way back (worked out from the saved state, so it also shows after a reload)
    if (owed) card.append(backBanner(owed, hasAudio));
    const grid = el('div', 'screen-grid blocks'), revealNodes = [];
    cur = { sc, revealNodes, spans: [], hasAudio, autoplay, over: false, armed: false, ui: null, slide: null, gate: null, standard: '' };
    let rows = 0, aside = null;
    const put = n => { grid.append(n); rows++; return n; };
    const inAside = b => MEDIA.has(b.kind) && b.at === undefined;
    if ((sc.blocks || []).some(inAside)) {                      // the slide comes first, so on a phone the picture is above the voice and the words
      aside = el('div', 'col-aside'); aside.setAttribute('role', 'group'); aside.setAttribute('aria-label', 'Pictures and sources'); grid.append(aside);
    }

    const nav = el('div', 'nav'), standard = 'Answer every question to continue.';
    const gate = el('p', 'gatemsg', autoplay && sc.type === 'ask' ? 'The questions appear when the voice stops. Answer them to continue.' : standard);
    cur.gate = gate; cur.standard = standard;
    const nextStage = SCREENS[i + 1] && SCREENS[i + 1].stage !== sc.stage ? SCREENS[i + 1].stage : null;
    const last = SCREENS[i + 1] && SCREENS[i + 1].type === 'results';
    const back = button('btn ghost', '‹ Back', 'Back to the previous screen', () => goBack());
    const next = button('btn primary', last ? 'See my results ›' : nextStage ? `Continue to ${STAGE[nextStage]} ›` : 'Next ›', last ? 'See my results' : nextStage ? `Continue to ${STAGE[nextStage]}` : 'Next screen', () => goNext());
    const refresh = () => { const lock = locked(sc); next.disabled = lock; gate.hidden = !lock; syncNav(i); };

    if (narr.length) {
      const caps = el('p', hasAudio ? 'caps' : 'caps plain'); const spans = narr.map(t => { const s = el('span', '', t + ' '); caps.append(s); return s; });
      caps.hidden = hasAudio && !capsOn;
      cur.spans = spans;
      if (hasAudio) { if (!autoplay) caps.classList.add('still'); put(voiceBar(sc, caps, spans)); }
      put(caps);
    }

    (sc.blocks || []).forEach(b => { const n = blockNode(b); if (inAside(b)) aside.append(n); else put(n); });
    grid.querySelectorAll('[data-at]').forEach(n => { if (autoplay && +n.dataset.at > 0) { n.hidden = true; revealNodes.push(n); } });

    if (sc.type === 'ask') (sc.questions || []).forEach((q, k, all) => {
      const n = put(questionNode(QBY[q.id], refresh, REVIEW ? 'review' : 'run'));
      // the instruction of a group of questions ("Sort twelve topics into three branches") is the screen's heading, far above the questions on a phone: say it again on the first card of the group
      if (q.context && !/^(Exit ticket|The big question)/.test(q.context) && (k === 0 || all[k - 1].context !== q.context)) n.prepend(el('p', 'qctx', q.context));
      if (autoplay) { n.dataset.at = AFTER; n.hidden = true; revealNodes.push(n); }       // the questions come when the voice has stopped
    });
    if (aside && rows) {                                       // two columns on a wide screen: the text column keeps its rows, the pictures span them
      grid.classList.add('has-aside');
      if ((sc.blocks || []).some(b => b.kind === 'slide')) grid.classList.add('has-slide');       // the picture gets the larger share of the width
      grid.style.gridTemplateRows = Array(rows - 1).fill('auto').concat('minmax(0,1fr)').join(' ');
      aside.style.gridRow = `1 / span ${rows}`;
    }
    card.append(grid);

    nav.append(back, next, gate); card.append(nav);
    const tip = el('p', 'hint keytip'); tip.append('Tip: press the ', el('kbd', '', '←'), ' and ', el('kbd', '', '→'), ' arrow keys to go back and forward.'); card.append(tip);
    gateEl = gate;
    refresh();
    main.replaceChildren(card);
    scrollTo(0, 0);
    if (opt.focus !== false) focusTitle(h2);
    if (opt.toQuestion) { const w = card.querySelector(`[data-qid="${opt.toQuestion}"]`); if (w) w.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' }); }     // back to the question that was missed
    if (autoplay) playScreen(sc, true); else { if (hasAudio) playScreen(sc, !!opt.voice); revealNow(); }
  }

  /* ---------- narration: play this screen's part of the voice, follow it, reveal what waits for it */
  function voiceBar(sc, caps, spans) {
    const tm = T[sc.id];
    const bar = el('div', 'voice'), btn = el('button', 'btn small', 'Play'); btn.type = 'button'; btn.id = 'pp';
    const track = el('div', 'track'); const fill = el('i'); track.append(fill);
    const dur = el('span', 'dur', '0:00 / ' + mmss(Math.round(tm.d)));
    const lab = el('label', 'row'); lab.style.cssText = 'margin:0;font-weight:500;gap:6px'; const cb = el('input'); cb.type = 'checkbox'; cb.name = 'read-along'; cb.checked = capsOn; cb.style.width = 'auto';
    lab.append(cb, document.createTextNode('Read along'));
    cb.addEventListener('change', () => { capsOn = cb.checked; write(localStorage, 'slt-caps', capsOn); caps.hidden = !capsOn; });
    btn.addEventListener('click', () => {
      if (!cur || cur.sc.id !== sc.id) return;
      if (cur.over || !cur.armed) return startRange(sc, true);  // Play for the first time, or Replay: from the start of this screen
      if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    });
    const skip = el('button', 'btn small ghost', 'Show everything'); skip.type = 'button'; skip.addEventListener('click', () => { revealNow(); });
    bar.append(btn, track, dur, lab, skip);
    cur.ui = { btn, fill, dur, caps };
    return bar;
  }
  const setBtn = text => { const b = $('#pp'); if (b) b.textContent = text; };
  function startRange(sc, fromStart) {
    const tm = T[sc.id], mine = sc.id;
    const go = () => {
      if (!cur || cur.sc.id !== mine) return;
      cur.over = false; cur.armed = true;
      if (fromStart || audio.currentTime < tm.from - 0.3 || audio.currentTime > tm.to) audio.currentTime = tm.from;
      if (cur.ui) cur.ui.caps.classList.remove('still');
      clearInterval(tick); tick = setInterval(step, 90);
      const p = audio.play();
      if (p && p.catch) p.catch(err => { if (err && err.name === 'AbortError') return; if (cur && cur.sc.id === mine) setBtn('Play'); });
    };
    if (voiceReady) go();
    else { setBtn('Loading the voice ...'); voiceLoad.then(() => { if (cur && cur.sc.id === mine) { if (voiceReady) go(); else setBtn('Play'); } }); }
  }
  function step() {                                            // about ten times a second while a screen's voice is on
    if (!cur || !cur.hasAudio || cur.over || !cur.armed) return;
    const tm = T[cur.sc.id], t = audio.currentTime;
    if (!audio.paused) follow(t);
    if (!audio.paused && t >= tm.to - 0.03) endRange();
  }
  function follow(t) {                                         // the sentence being read, the bar, the time, the picture and what is waiting to appear
    const c = cur; if (!c || !c.hasAudio) return;
    const tm = T[c.sc.id], starts = tm.s || []; let idx = 0;
    for (let k = 0; k < starts.length; k++) if (t >= starts[k] - 0.05) idx = k;
    c.spans.forEach((s, k) => { s.className = k < idx ? 'past' : k === idx ? 'on' : ''; });
    revealUpTo(idx);
    const rel = Math.max(0, Math.min(t - tm.from, tm.d));
    if (c.ui) { c.ui.fill.style.width = (tm.d ? Math.min(100, 100 * rel / tm.d) : 0) + '%'; c.ui.dur.textContent = `${mmss(Math.floor(rel))} / ${mmss(Math.round(tm.d))}`; }
    if (c.slide) c.slide.follow(t);
  }
  function endRange() {                                        // the voice of this screen has said everything it had to say
    const c = cur; if (!c || c.over) return;
    c.over = true; clearInterval(tick); tick = null;
    try { audio.pause(); } catch (e) { /* none */ }
    if (c.ui) { const d = mmss(Math.round(T[c.sc.id].d)); setBtn('Replay'); c.ui.fill.style.width = '100%'; c.ui.dur.textContent = `${d} / ${d}`; }
    c.spans.forEach(s => { s.className = 'past'; });
    if (c.slide) c.slide.rest();
    revealNow();
    toQuestion(c);
  }
  function toQuestion(c) {                                       // the lesson stops when it is the learner's turn: the first open question comes into view
    if (REVIEW || !c.sc.questions) return;
    const k = c.sc.questions.findIndex(q => !(S.ans[q.id] && S.ans[q.id].done));
    const w0 = k < 0 ? null : document.querySelectorAll('#screen .q')[k];
    if (!w0) return;
    const sim = document.querySelector('#screen .src.sim');     // a simulation card sits just above its question: bring the card into view, not only the question
    const clip = document.querySelector('#screen .src.clip');   // so does a video of ours
    const w = sim && !sim.hidden ? sim : clip && !clip.hidden ? clip : w0;
    announce(sim ? 'The voice has finished. You can try the simulation, then answer the question below to go on.' : clip ? 'The voice has finished. You can watch the video, then answer the question below to go on.' : 'The voice has finished. Answer the question below to go on.');
    const top = w.getBoundingClientRect().top;
    if (top > innerHeight - 160 || top < 60) w.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  function revealUpTo(idx) { if (!cur) return; cur.revealNodes.forEach(n => { if (n.hidden && +n.dataset.at <= idx) { n.hidden = false; n.classList.add('rev'); } }); }
  function revealNow() { revealUpTo(1e9); if (cur && cur.gate && cur.gate.textContent !== cur.standard) cur.gate.textContent = cur.standard; }
  /* The voice starts by itself only when a screen is reached for the first time. On a screen read before (Back, the screens list, review)
     the player is only made ready: the learner presses Play, and moving to another screen always stops the sound first. */
  function playScreen(sc, autoplay) {
    const mine = sc.id;
    audio.onplay = () => { if (cur && cur.sc.id === mine) { if (!cur.over) setBtn('Pause'); cur.began = true; if (cur.ui) cur.ui.caps.classList.remove('still'); } };
    audio.onpause = () => { if (cur && cur.sc.id === mine && !cur.over) setBtn('Play'); };
    audio.onended = () => { if (cur && cur.sc.id === mine) endRange(); };
    if (!autoplay) { setBtn('Play'); return; }
    startRange(sc, true);
    setTimeout(() => { if (cur && cur.sc.id === mine && !cur.began) revealNow(); }, 6000);      // the sound is blocked or slow: show everything anyway
  }
  function stopAudio() { clearInterval(tick); tick = null; try { audio.pause(); audio.onended = audio.onplay = audio.onpause = null; } catch (e) { /* none */ } }

  /* ---------- summary, posting and results */
  const LEVEL_SAYS = { SEC: 'You are ready for the next lesson.', DEV: 'Go over the lesson again before the next one, especially the parts you missed.', NY: 'Listen to the lesson again, and ask your teacher for help.' };
  function summarize() {
    const checks = { n: 0, first: 0, second: 0, shown: 0 }, exit = { score: 0, max: 0 }, uaq = { score: 0, max: 0 };
    const questions = [], written = [], missed = [];
    let answered = 0;
    QS.forEach(({ q, sc }) => {
      const a = S.ans[q.id]; if (!a || !a.done) return;
      answered++;
      if (q.mode === 'check') { checks.n++; if (a.res === 'first') checks.first++; else if (a.res === 'second') checks.second++; else { checks.shown++; missed.push(q.id); } }
      else if (q.mode === 'quiz') {
        const g = q.group === 'exit' ? exit : q.group === 'uaq' ? uaq : null;
        if (g) { g.score += a.score; g.max += a.max; }
        if (q.group === 'exit' && a.score < a.max) missed.push(q.id);
      }
      if (q.kind === 'write' || q.group) written.push({ q: String(q.prompt || '').slice(0, 160), a: String(valueText(q, firstVal(q, a))).slice(0, 600), group: q.group || '', m: String(q.model || q.eg || '').slice(0, 300) });
      questions.push({ id: q.id, screen: sc.id, result: a.res || '' });
    });
    const pct = exit.max ? Math.round(100 * exit.score / exit.max) : null;
    return { checks, exit: Object.assign(exit, { pct }), uaq, level: pct === null ? null : K.levelFor(pct), missed, questions, written, answered, total: QS.length, minutes: Math.round(S.secs / 6) / 10 };
  }
  /* ---------- results: nothing is sent in test mode; with a service connected the old pages' records go out (legacy.js has the protocol) */
  const cps = () => SCREENS.filter(sc => sc.cp && sc.old);                                    // the checkpoints of the old page, in order: one ask screen each
  const cpDone = sc => (sc.questions || []).length > 0 && sc.questions.every(x => (S.ans[x.id] || {}).done);
  const cpRows = () => cps().map(sc => ({ code: sc.cp, title: sc.old.title, gate: sc.gate, exit: !!sc.old.exit, done: cpDone(sc), fields: (sc.questions || []).map((x, i) => Object.assign({ q: x, a: S.ans[x.id] }, sc.old.fields[i])) }));
  const legacyTell = (type, extra) => {
    const rows = cpRows();
    return Legacy.tell(CFG.service, me.code, Legacy.record(type, { attempt: S.attempt, subject: meta.subject, lesson: meta.badge, title: meta.title, code: me.code, name: S.name, cls: S.cls, startedAt: S.startedAt }, rows.filter(r => r.done).length, rows.length, extra));
  };
  function legacyBegin() {                                     // the old pages' begin(): the attempt gets its number and start time once; every Start or Continue tells the service
    const fromTest = String(S.attempt || '').includes('|');    // a number made in test mode: replace it
    if (!S.attempt || fromTest) S.attempt = Legacy.attemptId();
    if (!S.startedAt || fromTest) S.startedAt = new Date().toISOString();
    S.name = String(me.name || '').trim(); S.cls = String(me.cls || '').trim().toUpperCase() || '-';
    save(); legacyTell('start');
  }
  function legacyAnswered(q) {                                 // a checkpoint is answered when all its questions are: 'progress' goes out, and 'finish' after the last one
    if (REVIEW) return;
    const it = QBY[q.id]; if (!it || !it.sc.cp || !cpDone(it.sc)) return;
    const rows = cpRows();
    if (rows.every(r => r.done)) legacyFinish(); else legacyTell('progress');
  }
  async function legacyFinish() {                              // 'finish' goes out once, when the last checkpoint is answered; calling this again only tries the outbox once more
    const mine = S;
    let state;
    if (!mine.sentFinish) { mine.sentFinish = true; save(); state = await legacyTell('finish', Legacy.results(cpRows(), mine.startedAt, Date.now())); }
    else state = await Legacy.flush(CFG.service, me.code);
    if (S === mine) { S.sent = state; save(); const n = $('#sendstate'); if (n) n.textContent = sentText(state); }
    return state;
  }
  async function post(type) {
    if (REVIEW) return 'review';                               // a review never sends anything
    if (TEST) { if (type === 'finish') { S.sent = 'test'; save(); const n = $('#sendstate'); if (n) n.textContent = sentText('test'); } return 'test'; }
    return type === 'finish' ? legacyFinish() : 'later';       // the old protocol sends 'progress' after each checkpoint (legacyAnswered), not when a stage ends
  }
  const sentText = s => s === 'sent' ? 'Your results have been sent and saved.' : s === 'test' ? 'Test mode: results are not sent anywhere.' : 'Your results are saved on this device and will be sent when you open your lessons online.';

  function resources(card) {                                   // the links and videos of the lesson, opened inside the page
    const list = (L.links || []);
    if (!list.length) return;
    card.append(el('h3', '', 'Links and videos from this lesson'));
    const box = el('div', 'resources');
    list.forEach(r => {
      if (r.kind === 'video') box.append(Reader.videoNode({ id: r.id, start: r.start || 0, title: r.title, channel: '', look: r.look || '' }));
      else box.append(blockNode({ kind: 'link', outlet: r.outlet, title: r.title, url: r.url, look: r.look, kindLabel: { picture: 'Picture page', notes: 'Notes' }[r.kind] }));
    });
    card.append(box);
  }

  function results() {
    stopAudio(); cur = null; gateEl = null;
    const m = summarize();
    const noDetail = REVIEW && !(S.finished && m.answered > 0);    // finished on another device: the details of the answers are not here
    const card = el('section', 'card screen'); card.id = 'screen';
    const h2 = el('h2', '', L.title);
    card.append(el('div', 'stagebanner', 'Your results'), h2);
    if (noDetail) card.append(el('p', '', 'Your results for this lesson are already saved. The details of your answers are not on this device.'));
    else {
      if (m.level) {
        const lb = el('div', 'levelbox ' + m.level.code);
        const l1 = el('div'); l1.append(el('div', 'big', `${m.exit.score} / ${m.exit.max}`), el('div', 'muted', `Exit ticket · ${m.exit.pct}%`));
        const l2 = el('div'); l2.append(el('div', 'lv', m.level.name), el('div', 'muted', LEVEL_SAYS[m.level.code]));
        lb.append(l1, l2); card.append(lb);
      }
      const stat = el('div', 'stat');
      const tile = (label, value) => { const d = el('div'); d.append(el('b', '', value), el('span', 'muted', label)); stat.append(d); };
      if (m.checks.n) { tile('Checks right first time', `${m.checks.first} of ${m.checks.n}`); tile('Right on the second or third try', `${m.checks.second} of ${m.checks.n}`); if (m.checks.shown) tile('Needed the explanation again', `${m.checks.shown} of ${m.checks.n}`); }
      if (m.uaq.max) tile('Big question: parts right', `${m.uaq.score} of ${m.uaq.max}`);
      tile('Time', `${m.minutes} min`);
      card.append(stat);
      if (!TEST && (m.uaq.max || m.written.length)) card.append(el('p', 'hint', 'Your teacher reads your written answers and marks your explanation of the big question.'));
      if (m.missed.length) {
        card.append(el('h3', '', 'What to review'));
        const ul = el('ul', 'review');
        m.missed.forEach(id => {
          const it = QBY[id], q = it.q, li = el('li'); if (q.context) li.append(el('b', '', lead(q.context))); li.append(rich(q.prompt)); li.append(document.createElement('br'));
          const ans = answerText(q); if (ans) li.append(el('span', 'muted', 'Answer: ' + endStop(ans) + ' '));
          const r = el('button', 'btn small ghost', 'Go to that screen ›'); r.type = 'button'; r.setAttribute('aria-label', 'Go to that screen: ' + screenName(SCREENS[it.i])); r.addEventListener('click', () => goTo(it.i)); li.append(r);
          ul.append(li);
        });
        card.append(ul);
      } else if (m.level) card.append(el('p', '', 'You answered every exit ticket question correctly. Well done.'));
    }
    resources(card);
    const sendNote = el('p', 'sendstate'); sendNote.id = 'sendstate'; card.append(sendNote);
    const nav = el('div', 'nav');
    const done = el('a', 'btn primary', 'Back to my lessons ›'); done.href = '../'; done.setAttribute('aria-label', 'Back to my lessons');
    if (noDetail) nav.append(el('span'), done);
    else nav.append(button('btn ghost', 'Print or save my report', null, () => { buildReport(m); print(); }), done);
    card.append(nav);
    main.replaceChildren(card);
    scrollTo(0, 0);
    if (REVIEW) { sendNote.textContent = S.sent ? sentText(S.sent) : ''; focusTitle(h2); return; }   // review: nothing is changed or sent
    if (!S.finished) {
      S.finished = true; S.stagesDone[L.stages[L.stages.length - 1].id] = true;
      const fin = K.finishedLocal(me.code); if (!fin.includes(CODE)) { fin.push(CODE); K.write(localStorage, K.finishedKey(me.code), fin); }
      save();
    }
    sendNote.textContent = S.sent ? sentText(S.sent) : 'Sending your results ...';
    if (!S.sent || S.sent === 'waiting') post('finish');
    focusTitle(h2);
  }

  function buildReport(m) {
    const r = $('#report'); r.replaceChildren();
    r.append(el('h1', '', `${L.subject} · ${L.title}`));
    r.append(el('p', '', `${me.name}${me.cls ? ' · class ' + me.cls : ''} · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · Form One`));
    r.append(el('p', '', (m.level ? `Exit ticket: ${m.exit.score} of ${m.exit.max} (${m.exit.pct}%). Level: ${m.level.name}. ` : '') + `Checks right first time: ${m.checks.first} of ${m.checks.n}. Time: ${m.minutes} minutes.`));
    r.append(el('h2', '', 'Questions and your answers'));
    const t = el('table'), h = el('tr'); ['Question', 'Your answer', 'Correct answer', 'Result'].forEach(x => h.append(el('th', '', x))); t.append(h);
    let firstOnly = false;
    QS.forEach(({ q: q0 }) => {
      const a = S.ans[q0.id]; if (!a || !a.done) return;
      const q = shownVersion(q0, a), tr = el('tr'), mark1 = q.mode === 'quiz' && a.t1 && a.t1.val !== undefined;       // a mastery-check row shows the first answer and the result of the first try
      if (mark1) firstOnly = true;
      [(q.context ? lead(q.context) : '') + String(q.prompt).replace(/\*\*/g, ''), valueText(q, firstVal(q, a)), answerText(q), a.res === 'right' || a.res === 'first' ? 'Right' : a.res === 'second' ? 'Right, second or third try' : a.res === 'shown' ? 'Right, after the explanation again' : a.res === 'partial' ? 'Partly right' : a.res === 'wrong' ? 'Not right' : 'Saved'].forEach(x => tr.append(el('td', '', x)));
      t.append(tr);
    });
    r.append(t);
    if (firstOnly) r.append(el('p', '', 'For the exit ticket and the big question the table shows your first answer, because that is the one that was marked.'));
  }

  /* ---------- the Left and Right arrow keys: Back and Next, but never while the learner is typing or using a control that needs the arrows */
  const TYPES_WITH_ARROWS = new Set(['text', 'search', 'tel', 'url', 'email', 'password', 'number', 'date', 'datetime-local', 'month', 'time', 'week', 'color', 'range', 'radio']);
  function needsArrows(t) {
    if (!t || t === document.body || t === document.documentElement) return false;
    if (t.isContentEditable) return true;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.tagName === 'VIDEO') return true;        // a video's own arrow keys skip back and forward: they must not turn the page
    if (t.tagName === 'INPUT') return TYPES_WITH_ARROWS.has(String(t.type || 'text').toLowerCase());
    if (t.closest && t.closest('[role=slider],[role=spinbutton],[role=listbox],[role=combobox],[role=radiogroup],[role=radio],[role=tablist],[role=tab],[role=menu],[role=menuitem],[role=tree],[role=grid],[role=textbox],[role=searchbox],[role=scrollbar]')) return true;
    if (t.scrollWidth > t.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(t).overflowX)) return true;     // a wide table that the arrows scroll
    return false;
  }
  addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (Reader.isOpen() || document.querySelector('.src.video.theatre')) return;      // the reader panel or the larger video view is open: the lesson behind it stays where it is
    if (needsArrows(e.target)) return;
    e.preventDefault();
    if (e.key === 'ArrowRight') goNext(); else goBack();
  });

  /* ---------- go */
  window.addEventListener('online', () => Legacy.flush(CFG.service, me.code));
  if (S.finished && S.i < 0) S.i = SCREENS.length - 1;
  buildRail();
  if (WANT_REVIEW && completed()) REVIEW = true;
  startScreen({ focus: false });
  /* For testing: S (the saved state, always the current one), SCREENS, show(i) (shows screen i with no gate checks, as before), summarize(), TEST.
     Added: go(i) (the gated move the buttons and keys use), next(), back(), review (true while reviewing), enterReview(i), restart(). */
  window.__lesson = { get S() { return S; }, SCREENS, show, summarize, TEST, go: goTo, next: goNext, back: goBack, audio, T, L, get cur() { return cur; }, get review() { return REVIEW; }, enterReview, restart };
})();
