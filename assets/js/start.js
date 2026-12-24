/* Start page: sign in with a student code, then the subjects and the lessons in them. A finished lesson opens in review mode.
   Lessons open one by one in each subject (when the results service is connected); in test mode every lesson is open. */
(async function () {
  'use strict';
  const { $, el, read, write, drop } = K;
  if (!$('#join') || !$('#subjectTitle') || !$('#content')) { document.body.prepend(el('p', 'card', 'This page is out of date. Reload it (press Ctrl+R, or pull down on a phone) to carry on.')); return; }   // an old copy of the page was kept by the browser
  let CFG;
  try { CFG = await K.json('config.json'); } catch (e) { $('#content').append(el('p', 'card', 'The lessons could not be loaded. Check your internet and reload the page.')); return; }
  const TEST = !CFG.service;
  const LOCK = !TEST && CFG.lock !== false;
  const soon = CFG.notReady || 'Coming soon';
  const byOrder = (a, b) => a.term - b.term || a.week - b.week || String(a.badge || a.code).localeCompare(String(b.badge || b.code));
  const lessons = CFG.lessons.slice();
  const subjects = [...new Set(lessons.map(l => l.subject))];
  const inOrder = subject => lessons.filter(l => l.subject === subject).sort(byOrder);
  let me = read(sessionStorage, K.WHO) || read(localStorage, K.WHO);
  let remember = !!read(localStorage, K.WHO);
  let view = { subject: null };

  const finished = () => new Set([...(me.done || []), ...K.finishedLocal(me.code)]);
  function keep() { write(sessionStorage, K.WHO, me); if (remember) write(localStorage, K.WHO, me); else drop(localStorage, K.WHO); }
  function notice(text) { $('#notice').textContent = text; $('#notice').hidden = !text; }
  function message(text, busy) { $('#msg').textContent = text; $('#msg').className = busy ? 'busy' : ''; }
  const chev = () => { const s = el('span', '', '›'); s.setAttribute('aria-hidden', 'true'); return s; };
  const nextOf = (subject, done) => inOrder(subject).find(l => l.ready !== false && !done.has(l.code)) || null;
  const subjectId = name => 'sub-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  /* TEST MODE ONLY (does nothing when a results service is connected): to try the review of a finished lesson without doing a whole
     lesson first, open this page with ?testdone=geography-L001 (that lesson is marked finished on this device), ?testdone=all, or
     ?testdone=none (clears them). It only changes this browser's own test data. */
  function applyTestDone() {
    if (!TEST || !me || !me.code) return;
    const raw = new URLSearchParams(location.search).get('testdone');
    if (raw === null) return;
    const want = raw.trim();
    const ready = lessons.filter(l => l.ready !== false).map(l => l.code);
    const codes = want.toLowerCase() === 'all' ? ready : want.toLowerCase() === 'none' || want === '' ? [] : want.split(/[\s,;]+/).filter(c => ready.includes(c));
    me.done = []; keep();
    K.write(localStorage, K.finishedKey(me.code), codes);
    history.replaceState(null, '', location.pathname);          // so a reload does not repeat it
  }

  function showSignIn(text) {
    $('#join').hidden = false; $('#mine').hidden = true; $('#who').hidden = true;
    $('#hello').textContent = 'My lessons';
    message(text || '');
    $('#code').focus();
  }

  /* A lesson card: finished lessons open in review mode, the next lesson starts or continues, later lessons stay locked. */
  function lessonCard(l, state, waitFor, isNext) {
    const mine = read(localStorage, 'slt-lesson:' + me.code + ':' + l.code) || {};
    const began = mine.i > 0 && !mine.finished;                 // some of it done, not finished
    const again = state === 'done' && began;                    // finished once, and a new attempt has been started
    const card = el(state === 'locked' || state === 'soon' ? 'div' : 'a', 'lesson ' + state);
    if (state === 'done' && !again) card.href = 'lesson/?l=' + encodeURIComponent(l.code) + '&review=1';
    else if (state !== 'locked' && state !== 'soon') card.href = 'lesson/?l=' + encodeURIComponent(l.code);
    const badge = el('span', 'badge'); badge.setAttribute('aria-hidden', 'true');
    if (state === 'done') badge.innerHTML = K.ICON.check; else if (state === 'locked') badge.innerHTML = K.ICON.lock; else badge.textContent = l.badge || '';
    const status = state === 'done' ? (again ? 'Finished · new attempt started' : 'Finished') : state === 'soon' ? soon : state === 'locked' ? 'Locked' : began ? 'In progress' : isNext ? 'Up next' : '';
    const top = el('span', 'l-top'); top.append(badge, el('span', 'status', status));
    card.append(top, el('h3', '', l.title), el('p', '', l.about || ''));
    if (state !== 'soon') card.append(el('p', 'hint', `${l.minutes || 15} minutes${l.questions ? ' · ' + l.questions + ' questions' : ''}${l.audio === false ? ' · text only for now' : ''}`));
    if (state === 'locked') card.append(el('p', 'why', `Locked. Finish “${waitFor}” first.`));
    else if (state !== 'soon') {
      const act = el('span', 'action', state === 'done' ? (again ? 'Open' : 'Review this lesson') : began ? 'Continue' : 'Start lesson');
      act.append(chev()); card.append(act);
    }
    return card;
  }

  function show() {
    applyTestDone();
    $('#join').hidden = true; $('#mine').hidden = false; $('#who').hidden = false;
    $('#whoName').textContent = `${me.name}${me.cls ? ' · ' + me.cls : ''}`;
    $('#hello').textContent = 'Hello, ' + me.name.split(' ')[0];
    const done = finished();
    const total = lessons.filter(l => l.ready !== false).length, fin = lessons.filter(l => l.ready !== false && done.has(l.code)).length;
    $('#count').textContent = `${fin} of ${total} ${total === 1 ? 'lesson' : 'lessons'} finished`;
    $('#fill').style.width = (100 * fin / Math.max(total, 1)) + '%';
    const saved = (read(localStorage, 'slt-view:' + me.code) || {}).subject;
    if (!view.subject || !subjects.includes(view.subject)) {
      const firstOpen = subjects.find(s => nextOf(s, done));
      const firstReady = subjects.find(s => inOrder(s).some(l => l.ready !== false));
      view.subject = (subjects.includes(saved) ? saved : null) || firstOpen || firstReady || subjects[0];
    }
    const tabs = $('#subjects'); tabs.replaceChildren();
    tabs.setAttribute('aria-orientation', window.matchMedia && matchMedia('(min-width:900px)').matches ? 'vertical' : 'horizontal');
    subjects.forEach((s, k) => {
      const all = inOrder(s), ready = all.filter(l => l.ready !== false), n = ready.filter(l => done.has(l.code)).length;
      const b = el('button', 'tab' + (!ready.length ? ' locked' : ''));
      b.type = 'button'; b.id = 'tab-' + subjectId(s); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(s === view.subject));
      b.setAttribute('aria-controls', 'panel'); b.tabIndex = s === view.subject ? 0 : -1;
      b.append(document.createTextNode(s), el('small', '', ready.length ? `${n} of ${ready.length} done` : soon));
      b.addEventListener('click', () => pick(s));
      b.addEventListener('keydown', e => {                       // arrow keys move between the subjects
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        const to = step ? (k + step + subjects.length) % subjects.length : e.key === 'Home' ? 0 : e.key === 'End' ? subjects.length - 1 : null;
        if (to === null) return;
        e.preventDefault(); pick(subjects[to], true);
      });
      tabs.append(b);
    });
    const list = inOrder(view.subject), panel = $('#panel'); panel.replaceChildren();
    panel.setAttribute('aria-labelledby', 'tab-' + subjectId(view.subject));
    $('#subjectTitle').textContent = view.subject;
    const next = nextOf(view.subject, done);
    let wk = null;
    list.forEach(l => {
      const key = l.term + '.' + l.week;
      if (key !== wk) { wk = key; panel.append(el('h3', 'wk-h', `Term ${l.term} · Week ${l.week}`)); }
      const state = l.ready === false ? 'soon' : done.has(l.code) ? 'done' : LOCK && (!next || next.code !== l.code) ? 'locked' : 'open';
      panel.append(lessonCard(l, state, next && next.title, !!next && l.code === next.code));
    });
    if (!list.length) panel.append(el('p', 'hint', 'No lessons in this subject yet.'));
  }
  function pick(subject, focus) {
    view.subject = subject; write(localStorage, 'slt-view:' + me.code, { subject }); show();
    if (focus) { const t = $('#subjects [aria-selected=true]'); if (t) t.focus(); }
  }

  /* The results service speaks the old Tanzanian pages' protocol (legacy.js). Its answer lists the finished lessons by their old names ("Geography L001"): those are
     turned into the lessons of this site. Results waiting on this device are sent first, so that the list the service gives back is up to date. */
  const doneHere = answer => Legacy.doneSlugs(lessons, answer.done);
  async function sync() {
    if (TEST || !me) return;
    const code = me.code;
    try {
      await Legacy.flush(CFG.service, code);
      const answer = await K.call(CFG.service, { action: 'me', code }, 20000);
      if (!me || me.code !== code) return;                       // signed out while waiting
      if (answer && answer.ok) { Object.assign(me, { name: answer.name, cls: answer.cls, done: doneHere(answer) }); keep(); show(); notice(''); }
      else if (answer && answer.error === 'unknown code') signOut('Your code was not recognised. Ask your teacher for a new code.');
    } catch (e) { if (me) notice('You are offline. Your lessons are saved on this device and your results will be sent when you are back online.'); }
  }
  addEventListener('online', sync);

  function signOut(text) { me = null; drop(sessionStorage, K.WHO); drop(localStorage, K.WHO); showSignIn(text); }
  $('#out').addEventListener('click', () => signOut(''));
  $('#testnote').hidden = !TEST;
  if (TEST && !$('#code').value) $('#code').value = 'TEST01';

  $('#signin').addEventListener('submit', async ev => {
    ev.preventDefault();
    const code = $('#code').value.replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) return message('Type your code: six letters and numbers.');
    $('#go').disabled = true; message('Checking your code ...', true);
    try {
      if (TEST) { me = { code, name: 'Test student', cls: 'TEST', done: [] }; }
      else {
        const answer = await K.call(CFG.service, { action: 'me', code }, 20000);
        if (!answer || !answer.ok) { message(answer && answer.error === 'unknown code' ? 'That code is not on the class list. Check it and try again, or ask your teacher for help.' : 'Could not check your code. Try again.'); return; }
        me = { code, name: answer.name, cls: answer.cls, done: doneHere(answer) };
      }
      remember = $('#remember').checked; keep(); message(''); show(); sync();
    } catch (e) { message('No connection. Check your internet and try again.'); }
    finally { $('#go').disabled = false; }
  });

  if (me && me.code) { show(); sync(); } else showSignIn('');
})();
