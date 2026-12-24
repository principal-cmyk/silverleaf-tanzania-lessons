/* The results service of the school, spoken the way the OLD Tanzanian lesson pages speak it (the pages of the first Tanzanian site).
   This site only ever talks to that one service, so there is no second protocol. "service" in config.json empty = test mode: nothing here is used.
   "service" set = the address of the web app; then:
     - signing in:   POST {action:'me', code}  ->  {ok, name, cls, done:[lesson ids such as "Geography L001"]}          (start.js)
     - results:      POST a record {type:'start'|'progress'|'finish', attempt, subject, lesson, title, code, name, cls, startedAt, answered, total, ...}
                     ->  {ok:true}; a 'finish' record also carries minutes, first, second, shown, exitScore, exitMax, level, missed, questions, written.
   Every request is a POST with the body sent as text/plain (no CORS preflight), like the old pages. Records that could not be sent wait in this browser
   (key slt-outbox:<code>) and go out the next time a page of the site is opened online. Only keys that start with "slt-" are used here.
   The functions that work out the record (rowResult, results, record) are plain functions of the lesson's data: lesson.js collects the data. */
(function () {
  'use strict';
  const Legacy = {};
  const WORDS = { 'right first time': 'first time', 'right on the second try': 'second try', 'shown the answer': 'answer shown', sent: 'sent' };       // what the old pages call each result in the 'questions' list of a finish record

  /* ---------- who has finished what */
  /* The service answers with lesson ids ("Geography L001"). The lessons here are known by their folder name (geography-L001), so the ids are turned into those names.
     A record of the oldest kind has only the lesson number ("L001"): that is still understood for Mathematics and for Chemistry L029, as on the old home page. */
  Legacy.doneSlugs = (lessons, ids) => {
    const all = new Set(Array.isArray(ids) ? ids.map(String) : []);
    return lessons.filter(l => all.has(l.legacyId) || ((l.subject === 'Mathematics' || l.legacyId === 'Chemistry L029') && all.has(l.badge))).map(l => l.code);
  };

  /* ---------- the retry versions of a question (the old pages' version() and reorder())
     q.alt holds the other versions of a checked question. The learner meets, in turn: the question, alt[0], alt[1] ..., then the question once more: version w is the one shown
     after w wrong answers. A choice question shows its options in another order in a later version; the order is made from the checkpoint's code, the version and the place
     of the question in its checkpoint, so it is the same again after a reload. cp = the checkpoint's code ("C4"), n = the place of the question in it (0, 1 ...). */
  const looseOption = t => /above|below|both|all of|none of|neither|either/i.test(t);      // "all of the above" must stay where it is
  Legacy.version = (q, w, cp, n) => {
    if (!w) return q;
    const pool = [...(q.alt || []).map(a => Object.assign({}, q, a)), q], base = pool[(w - 1) % pool.length];
    if (base.kind !== 'choice' || base.options.some(looseOption)) return base;
    const seed = [...String(cp)].reduce((h, c) => h * 31 + c.charCodeAt(0), w) % 100000;
    const idx = base.options.map((_, i) => i); let s = (seed + 7) * 9301 + n * 4973;
    for (let i = idx.length - 1; i > 0; i--) { s = (s * 9301 + 49297) % 233280; const j = s % (i + 1); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    if (idx.every((x, i) => x === i)) idx.push(idx.shift());
    return Object.assign({}, base, { options: idx.map(i => base.options[i]), a: base.a === undefined ? undefined : idx.indexOf(base.a) });
  };

  /* ---------- the number of one attempt at a lesson: the time in base 36 and six random letters or digits, as the old pages make it */
  Legacy.attemptId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- sending and the outbox (the old rules: one record after the other, in order; a progress record replaces an older waiting one of the same attempt) */
  const box = code => K.read(localStorage, K.outboxKey(code)) || [];
  const keep = (code, list) => K.write(localStorage, K.outboxKey(code), list);
  Legacy.queue = (code, rec) => {
    let list = box(code);
    if (rec.type === 'progress') list = list.filter(o => !(o.type === 'progress' && o.attempt === rec.attempt));
    list.push(rec); keep(code, list);
  };
  Legacy.waiting = code => box(code).length;
  let running = null, again = false;
  /* Send what waits, oldest first. The first record that cannot be sent (no internet, a reply that is not {ok:true}) stops the run and stays where it is.
     Resolves to 'sent' when nothing is left waiting, otherwise 'waiting'. A second call while a run is going on makes that run look once more. */
  Legacy.flush = (service, code) => {
    if (!service || !code) return Promise.resolve('test');
    if (running) { again = true; return running; }
    const p = (async () => {
      await null;                                              // so that `running` is set before the first line below runs
      let failed = false;
      do {
        again = false;
        try {
          for (;;) {
            const list = box(code); if (!list.length) break;
            const item = list[0], reply = await K.call(service, item, 20000);
            if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'no answer');
            const now = box(code), text = JSON.stringify(item), at = now.findIndex(o => JSON.stringify(o) === text);
            if (at >= 0) { now.splice(at, 1); keep(code, now); }
          }
        } catch (e) { failed = true; }                          // no internet, or the service said no: the records stay and are tried again later
      } while (again && !failed);
      running = null;                                           // in the same step as the last check: nothing can slip in between
      return box(code).length ? 'waiting' : 'sent';
    })();
    running = p;
    return p;
  };
  Legacy.tell = (service, code, rec) => { Legacy.queue(code, rec); return Legacy.flush(service, code); };

  /* ---------- the records */
  /* c: {type, attempt, subject, lesson (the lesson number, "L001"), title, code, name, cls, startedAt}, answered = checkpoints answered, total = all checkpoints */
  Legacy.record = (type, c, answered, total, extra) => Object.assign({ type, attempt: c.attempt, subject: c.subject, lesson: c.lesson, title: c.title, code: c.code, name: c.name, cls: c.cls, startedAt: c.startedAt, answered, total }, extra || {});

  /* The result of one checkpoint in the old words. row = {gate:'check'|'any', fields:[{q (the question), a (its saved answer: res, ...)}]}.
     A checked checkpoint is "right first time" when every checked part was, "right on the second try" when a part needed the second or third try, and "shown the answer" when a part
     was right only after the learner had been sent back to the explanation (the retry rule: the old words 'third try' and 'fourth try' are no longer used). A checkpoint that is not checked is only "sent". */
  Legacy.rowResult = row => {
    if (row.gate !== 'check') return 'sent';
    const checked = row.fields.filter(f => f.q.mode === 'check' && f.a);
    if (checked.some(f => f.a.res === 'shown')) return 'shown the answer';
    return checked.some(f => f.a.res === 'second') ? 'right on the second try' : 'right first time';
  };

  /* What a 'finish' record adds. rows: every checkpoint of the lesson, in order: {code, title, gate, exit, done, fields:[{q, a, k (old kind), l (old label), m (old model answer)}]} */
  Legacy.results = (rows, startedAt, now) => {
    const done = rows.filter(r => r.done), checked = done.filter(r => r.gate === 'check');
    const res = new Map(done.map(r => [r, Legacy.rowResult(r)])), count = word => checked.filter(r => res.get(r) === word).length;
    const exit = rows.find(r => r.exit), first = f => (f.a.t1 ? f.a.t1.ok : f.a.ok);        // the exit ticket counts the FIRST try of each part (the retry rule lets a learner try until right)
    const marks = exit && exit.done ? exit.fields.filter(f => f.a && typeof first(f) === 'boolean').map(first) : [], score = marks.filter(Boolean).length;      // the parts that have a right answer
    return {
      minutes: Math.round((now - Date.parse(startedAt)) / 60000),
      first: count('right first time'), second: count('right on the second try'), shown: count('shown the answer'),
      exitScore: marks.length ? score : '', exitMax: marks.length || '',
      level: marks.length ? (score >= 0.8 * marks.length ? 'Secure' : score >= 0.4 * marks.length ? 'Developing' : 'Not yet') : '',
      missed: checked.filter(r => res.get(r) !== 'right first time').map(r => r.title),
      questions: rows.map(r => ({ code: r.code, title: r.title, result: r.done ? WORDS[res.get(r)] || res.get(r) : 'not answered' })),
      written: rows.flatMap(r => r.done ? r.fields.map(f => f.k === 'text' ? { q: r.title + (f.l && f.l !== 'My answer' ? ' (' + f.l + ')' : ''), a: f.q.mode === 'quiz' && f.a.t1 && f.a.t1.val !== undefined ? f.a.t1.val : f.a.val, m: f.m || '' } : null) : []).filter(Boolean)
    };
  };

  window.Legacy = Legacy;
})();
