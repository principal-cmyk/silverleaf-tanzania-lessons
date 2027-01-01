/* The in-page reader: articles, book pages, pictures and videos open INSIDE the lesson, so a learner never has to leave the window.

   - A reader panel (a full-screen sheet on phones, a wide panel on large screens) with a clear "Back to the lesson" button, Escape to
     close, a focus trap, and the lesson behind it made inert. The lesson itself is never touched: its screen, its answers and its
     voice carry on exactly where they were (the voice has a small pause button in the panel).
   - A page is shown in a frame ONLY when its host is on the allow-list assets/embed-hosts.json (made by tools/check_embed_hosts.py).
     For every other host the panel shows a source card (outlet, date, title, what to look for, the key facts) and an
     "Open in a new tab" button as the last resort. Nothing is copied, proxied or re-hosted, and no block is bypassed.
   - Videos stay embedded (youtube-nocookie.com). "Open on YouTube" is a small second choice, there is a larger view, and an embed
     that cannot play is replaced by a card (never a blank box).
   Used by lesson.js through window.Reader. No libraries. */
(function () {
  'use strict';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const R = {};
  const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const host = url => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; } };
  const ICON = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>',
    out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>',
    voice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 010 7"/></svg>'
  };

  /* ---------- which hosts may be framed */
  let ALLOW = new Set(), loaded = null, BASE = './', AUDIO = null, VOICE_OK = () => false;
  const loadHosts = () => loaded || (loaded = fetch(BASE + 'assets/embed-hosts.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null)).then(j => { ALLOW = new Set(((j && j.allow) || []).map(h => String(h).toLowerCase().replace(/^www\./, ''))); })
    .catch(() => { ALLOW = new Set(); }));                      // no list, no frames: every source shows its card
  const isPdf = url => /\.pdf($|[?#])/i.test(url || '');
  const desktopLike = () => !!(window.matchMedia && matchMedia('(min-width: 900px) and (hover: hover)').matches);
  R.canFrame = url => {
    if (!/^https:/i.test(url || '')) return false;             // an http page cannot be shown inside an https page
    if (!ALLOW.has(host(url))) return false;
    return isPdf(url) ? desktopLike() : true;                  // PDFs open in the browser's own viewer: reliable on a computer, not on a phone
  };

  R.init = function (opt) {
    BASE = (opt && opt.base) || './';
    AUDIO = (opt && opt.audio) || null;
    VOICE_OK = (opt && opt.voiceOn) || (() => false);
    loadHosts();
    document.addEventListener('keydown', onKey, true);              // Escape closes the panel or the larger video view; Tab stays inside the panel
    window.addEventListener('popstate', () => { if (opened) shut(true); });
    try { if (history.state && history.state.slkReader) history.replaceState(null, ''); } catch (e) { /* none */ }     // a reload with the panel open leaves a stale marker
    if (AUDIO) ['play', 'pause', 'ended', 'emptied'].forEach(ev => AUDIO.addEventListener(ev, syncVoice));
  };

  /* ---------- the panel */
  let root = null, sheet, bar, kindEl, titleEl, srcEl, voiceBtn, newTab, body, trigger = null, opened = false, pushed = false, changed = [];

  function build() {
    if (root) return;
    root = el('div', 'reader'); root.id = 'reader'; root.hidden = true;
    sheet = el('div', 'reader-sheet'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'reader-title');
    bar = el('div', 'reader-bar');
    const back = el('button', 'rbtn primary'); back.type = 'button'; back.id = 'reader-back'; back.innerHTML = ICON.back; back.append(el('span', '', 'Back to the lesson'));
    back.addEventListener('click', () => R.close());
    const tools = el('div', 'reader-tools');
    voiceBtn = el('button', 'rbtn'); voiceBtn.type = 'button'; voiceBtn.hidden = true;
    voiceBtn.addEventListener('click', () => { if (!AUDIO) return; if (AUDIO.paused) AUDIO.play().catch(() => {}); else AUDIO.pause(); });
    newTab = el('a', 'rbtn ghost'); newTab.target = '_blank'; newTab.rel = 'noopener noreferrer'; newTab.hidden = true;
    tools.append(voiceBtn, newTab);
    const head = el('div', 'reader-head');
    kindEl = el('span', 'reader-kind'); titleEl = el('h2', 'reader-title'); titleEl.id = 'reader-title'; srcEl = el('span', 'reader-src');
    head.append(kindEl, titleEl, srcEl);
    bar.append(back, tools, head);
    body = el('div', 'reader-body');
    sheet.append(bar, body); root.append(sheet);
    root.addEventListener('mousedown', e => { if (e.target === root) R.close(); });         // a click on the dimmed lesson beside the panel closes it
    document.body.append(root);
  }

  function syncVoice() {
    if (!voiceBtn) return;
    const can = !!AUDIO && VOICE_OK() && !!AUDIO.currentSrc && !AUDIO.ended;
    voiceBtn.hidden = !can;
    if (!can) return;
    const on = !AUDIO.paused;
    voiceBtn.replaceChildren(); voiceBtn.insertAdjacentHTML('afterbegin', ICON.voice);
    voiceBtn.append(el('span', '', on ? 'Pause the voice' : 'Play the voice'));
    voiceBtn.setAttribute('aria-pressed', String(on)); voiceBtn.setAttribute('aria-label', on ? 'Pause the voice' : 'Play the voice');      // the words are hidden on phones: the name stays
  }

  const focusables = () => [...sheet.querySelectorAll('a[href],button:not([disabled]),summary,iframe,input,select,textarea,[tabindex]:not([tabindex="-1"])')]
    .filter(n => !n.hidden && !n.closest('[hidden]') && n.offsetParent !== null);

  function onKey(e) {
    if (e.key === 'Escape') {
      if (opened) { e.preventDefault(); e.stopImmediatePropagation(); R.close(); return; }
      const t = document.querySelector('.src.video.theatre');
      if (t) { e.preventDefault(); e.stopImmediatePropagation(); R.theatre(t, false); }
      return;
    }
    if (!opened) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.stopImmediatePropagation(); return; }   // never move the lesson behind the panel
    if (e.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) { e.preventDefault(); return; }
    const first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (!sheet.contains(at)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  }

  /* Everything outside `keep` becomes inert (no Tab, no screen reader, no clicks) while a panel or the larger video view is open. */
  function isolate(keep) {
    const list = [];
    for (let node = keep; node && node !== document.body; node = node.parentNode) {
      [...node.parentNode.children].forEach(sib => {
        if (sib !== node && sib.tagName !== 'SCRIPT' && sib.id !== 'announce' && !sib.inert) { sib.inert = true; list.push(sib); }
      });
    }
    return list;
  }
  const release = list => { list.forEach(n => { n.inert = false; }); list.length = 0; };
  function lockPage(on) {
    document.documentElement.classList.toggle('reader-open', on);
    if (on) changed = isolate(root); else release(changed);
  }

  /* ---------- what goes in the panel */
  function details(summary, items, open) {
    const d = el('details', 'r-facts'); if (open) d.open = true;
    d.append(el('summary', '', summary)); const ul = el('ul'); items.forEach(f => ul.append(el('li', '', f))); d.append(ul);
    return d;
  }
  function find(label, text) {
    const f = el('div', 'r-find'); f.append(el('b', '', label + ' '));
    f.append(K.rich ? K.rich(text) : document.createTextNode(text)); return f;
  }
  function lastResort(item, why) {
    const box = el('div', 'r-last');
    if (why) box.append(el('p', 'r-why', why));
    const a = el('a', 'btn' + (why ? ' primary' : ' small'), 'Open in a new tab'); a.href = item.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.insertAdjacentHTML('beforeend', ' ' + ICON.out);
    box.append(a, el('p', 'hint', 'The page opens in a separate tab. Your lesson stays here: come back to this tab to carry on.'));
    return box;
  }
  function cardBody(item) {
    const card = el('article', 'src r-card' + (item.type === 'book' ? ' book' : ''));     // outlet, date and title are in the panel's top bar
    if (item.where && item.type === 'book') card.append(el('p', 'r-where', item.where));
    const blocked = !!item.url && !R.canFrame(item.url);
    const points = item.facts && item.facts.length ? ', so the main points are here.' : '.';
    if (item.url) card.append(el('p', 'r-note', isPdf(item.url) && ALLOW.has(host(item.url)) && !desktopLike()
      ? 'This is a PDF file. Phones often cannot show a PDF inside a page' + points
      : 'This website does not allow its pages to be shown inside our lesson' + points));
    if (item.look) card.append(find(item.lookLabel || 'Find:', item.look));
    if (item.facts && item.facts.length) card.append(details(item.factsLabel || 'Key facts from this source', item.facts, true));
    if (item.url && blocked) card.append(lastResort(item, ''));
    return card;
  }
  function frameBody(item) {
    const wrap = el('div', 'r-framed');
    if (item.look) wrap.append(find(item.lookLabel || 'Find:', item.look));
    const box = el('div', 'r-frame'); const st = el('p', 'r-state', 'Opening the page ...'); st.setAttribute('role', 'status');
    const f = document.createElement('iframe');
    f.title = item.title || 'Source page'; f.src = item.url; f.referrerPolicy = 'no-referrer';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');   // no top navigation: a page cannot take the lesson over
    f.setAttribute('allow', '');
    let done = false;
    f.addEventListener('load', () => { done = true; st.hidden = true; });
    setTimeout(() => { if (!done && opened && st.isConnected) st.textContent = 'This page is slow to open. Wait a little, or use "Open in a new tab" at the top.'; }, 9000);
    box.append(f, st);
    wrap.append(box);
    if (item.facts && item.facts.length) wrap.append(details(item.factsLabel || 'Page not showing? Use the key facts', item.facts, false));
    return wrap;
  }
  function simBody(item) {                                      // a simulation of our own: the tasks beside or above it (they can be folded away), the simulation itself in a frame
    const wrap = el('div', 'r-framed r-sim');
    if (item.tasks && item.tasks.length) {
      const d = el('details', 'r-tasks'); d.open = true;
      d.append(el('summary', '', item.tasksLabel || 'What to do'));
      const ol = el('ol'); item.tasks.forEach(t => { const li = el('li'); li.append(K.rich ? K.rich(t) : document.createTextNode(t)); ol.append(li); }); d.append(ol);
      wrap.append(d);
    }
    const box = el('div', 'r-frame'); const st = el('p', 'r-state', 'Opening the simulation ...'); st.setAttribute('role', 'status');
    const f = document.createElement('iframe');
    f.title = item.title || 'Simulation'; f.src = item.url; f.referrerPolicy = 'no-referrer';
    f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');   // it runs by itself: no storage, no cookies, no way to reach the lesson; a link inside it opens in a new tab
    let done = false;
    f.addEventListener('load', () => { done = true; st.hidden = true; });
    setTimeout(() => { if (!done && opened && st.isConnected) st.textContent = 'The simulation is slow to open. Wait a little, or press "Back to the lesson" and open it again.'; }, 9000);
    box.append(f, st); wrap.append(box);
    return wrap;
  }
  function pictureBody(item) {
    const fig = el('figure', 'r-pic');
    const img = el('img'); img.src = item.src; img.alt = item.alt || '';
    const zbox = el('div', 'r-zoom'); zbox.append(img); fig.append(zbox);
    const cap = el('figcaption');
    if (item.caption) cap.append(K.rich ? K.rich(item.caption) : document.createTextNode(item.caption));
    if (item.credit) cap.append(el('span', 'credit', item.credit));
    if (cap.childNodes.length) fig.append(cap);
    const wrap = el('div', 'r-picwrap'); wrap.append(fig);
    const zoom = el('button', 'btn small ghost', 'Zoom in'); zoom.type = 'button'; zoom.setAttribute('aria-pressed', 'false');      // a picture with small writing: bigger, and moved around by scrolling
    zoom.addEventListener('click', () => {
      const on = zbox.classList.toggle('on'); zoom.setAttribute('aria-pressed', String(on)); zoom.textContent = on ? 'Zoom out' : 'Zoom in'; zhint.hidden = !on;
      if (on) { zbox.tabIndex = 0; zbox.setAttribute('role', 'region'); zbox.setAttribute('aria-label', 'Zoomed picture. Scroll to look around.'); } else { zbox.removeAttribute('tabindex'); zbox.removeAttribute('role'); zbox.removeAttribute('aria-label'); zbox.scrollTo(0, 0); }
    });
    const zhint = el('p', 'hint', 'Scroll or drag the picture to look around.'); zhint.hidden = true;
    wrap.append(zoom, zhint);
    if (item.url) { const a = el('a', 'btn small ghost', 'Open the picture page'); a.href = item.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.insertAdjacentHTML('beforeend', ' ' + ICON.out); wrap.append(a, el('p', 'hint', 'Opens in a new tab. Your lesson stays here.')); }
    return wrap;
  }

  /* ---------- open and close */
  R.isOpen = () => opened;
  R.open = async function (item, from) {
    build();
    if (opened) return;
    await loadHosts();
    if (opened) return;
    trigger = from || document.activeElement;
    const isSim = item.type === 'sim';                          // a simulation of our own (assets/sims/): always framed, with its tasks beside or above it
    const framed = isSim || (item.type !== 'picture' && R.canFrame(item.url));
    kindEl.textContent = item.kindLabel || (item.type === 'picture' ? 'Picture' : item.type === 'book' ? 'Book' : 'Article');
    const shortCap = c => { const t = String(c || '').replace(/\*\*/g, '').trim(); return t.length > 80 ? t.slice(0, 80).replace(/\s+\S*$/, '') + ' ...' : t; };
    titleEl.textContent = item.type === 'picture' ? (item.title || shortCap(item.caption) || 'Picture') : (item.title || 'Source');
    srcEl.textContent = item.type === 'picture' ? (item.credit || '') : item.type === 'book' ? (item.where || '') : [item.outlet, item.date].filter(Boolean).join(' · ');
    body.replaceChildren(item.type === 'picture' ? pictureBody(item) : isSim ? simBody(item) : framed ? frameBody(item) : cardBody(item));
    body.classList.toggle('is-frame', framed);
    newTab.hidden = !(framed && item.url) || isSim;
    if (framed) { newTab.href = item.url; newTab.replaceChildren(); newTab.append(el('span', '', 'Open in a new tab')); newTab.insertAdjacentHTML('beforeend', ICON.out); newTab.title = 'Open this page in a new tab'; newTab.setAttribute('aria-label', 'Open in a new tab'); }
    syncVoice();
    root.hidden = false; opened = true; lockPage(true);
    try { history.pushState({ slkReader: Date.now() }, ''); pushed = true; } catch (e) { pushed = false; }   // the phone's Back button closes the panel, not the lesson
    body.scrollTop = 0;
    const back = document.getElementById('reader-back'); if (back) back.focus({ preventScroll: true });
    const live = document.getElementById('announce'); if (live) { live.textContent = ''; setTimeout(() => { live.textContent = 'Opened: ' + titleEl.textContent + '. Press Escape to go back to the lesson.'; }, 60); }
  };
  function shut(fromPop) {
    if (!opened) return;
    opened = false; root.hidden = true; lockPage(false);
    body.replaceChildren();                                     // stops a frame, and anything playing in it
    if (pushed && !fromPop) { pushed = false; try { history.back(); } catch (e) { /* none */ } }
    pushed = false;
    const to = trigger && trigger.isConnected ? trigger : (document.getElementById('screen') || document.getElementById('content'));
    trigger = null;
    if (to && to.focus) {
      if (!to.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(to.tagName)) to.tabIndex = -1;
      to.focus({ preventScroll: true });
      requestAnimationFrame(() => { if (!opened && to.isConnected && (document.activeElement === document.body || !document.activeElement)) to.focus({ preventScroll: true }); });   // never leave the learner on the page body
    }
  }
  R.close = () => shut(false);

  /* A link that opens the panel; the real address stays on it (middle click, copy link, no JavaScript). */
  R.link = function (a, item) {
    a.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); R.open(item, a);
    });
    return a;
  };

  /* ---------- videos */
  let theatreInert = [];
  R.theatre = function (wrap, on) {
    const was = wrap.classList.contains('theatre');
    if (on === was) return;
    wrap.classList.toggle('theatre', on);
    document.documentElement.classList.toggle('theatre-open', on);
    const btn = wrap.querySelector('.vbig');
    if (btn) { btn.textContent = on ? 'Back to the lesson' : 'Larger view'; btn.setAttribute('aria-expanded', String(on)); }
    if (on) { wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', 'Video, larger view'); theatreInert = isolate(wrap); }
    else { wrap.removeAttribute('role'); wrap.removeAttribute('aria-label'); release(theatreInert); }
    if (btn) btn.focus({ preventScroll: true });
  };

  /* A video of our own (assets/videos/<id>.mp4, put into the lesson by tools/clip_cards.py): it plays inside the lesson, with its parts to jump to and its words to read.
     b: {clip, title, secs, channel?, look?, parts: [[start second, name, 1 if it asks the learner]], words: [[name, text]]}
     Only one sound at a time: pressing play here pauses the lesson's voice, and the voice starting pauses the video. */
  const clipsAll = () => document.querySelectorAll('.src.clip video');
  let clipHook = false;
  R.clipNode = function (b) {
    const n = el('div', 'src video clip');
    const len = b.secs ? ` (${mmss(Math.round(b.secs))})` : '';
    n.append(el('div', 'meta', `Video · ${b.channel || 'Silverleaf'}`), el('h3', '', b.title), el('p', 'hint', `Watch the video${len}. Its words are under it, if you want to read them.`));
    const box = el('div', 'video'); const v = document.createElement('video');
    v.controls = true; v.playsInline = true; v.preload = 'metadata';
    v.poster = `${BASE}assets/videos/${b.clip}.jpg`; v.src = `${BASE}assets/videos/${b.clip}.mp4`;
    v.setAttribute('aria-label', b.title);
    box.append(v);
    const note = el('p', 'v-note'); note.setAttribute('role', 'status'); note.hidden = true;
    n.append(box, note);
    const tools = el('div', 'vtools');
    const big = el('button', 'btn small ghost vbig', 'Larger view'); big.type = 'button'; big.setAttribute('aria-expanded', 'false');
    big.addEventListener('click', () => R.theatre(n, !n.classList.contains('theatre')));
    tools.append(big); n.append(tools);

    const parts = (b.parts || []).filter(p => p && p.length > 1);
    const chips = [], heads = [];
    if (parts.length > 1) {                                                   // the parts: each one is a button that jumps there and plays
      const row = el('div', 'vparts'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Parts of the video: press one to jump to it');
      parts.forEach(p => {
        const c = el('button', 'vpart' + (p[2] ? ' ask' : ''), p[1]); c.type = 'button';
        c.append(el('span', 't', mmss(Math.floor(p[0]))));
        c.addEventListener('click', () => { try { v.currentTime = p[0] + 0.05; } catch (e) { /* not ready yet: it starts from the beginning */ } v.play().catch(() => {}); });
        chips.push(c); row.append(c);
      });
      n.append(row);
    }
    if (b.look) { const look = el('div', 'look'); look.append(el('b', '', 'Look and listen for: ')); look.append(K.rich ? K.rich(b.look) : document.createTextNode(b.look)); n.append(look); }
    if ((b.words || []).length) {                                              // the words of the video, part by part: for reading, and for a learner who cannot play it
      const d = el('details', 'vwords'); d.append(el('summary', '', 'Read the words of the video'));
      b.words.forEach((w, i) => {
        const h = el('h4', '', w[0]); const st = parts[i]; if (st) h.append(el('span', 't', ' · ' + mmss(Math.floor(st[0]))));
        d.append(h, el('p', '', w[1])); heads.push(h);
      });
      n.append(d);
    }

    /* which part is playing: its button carries aria-current and its words are marked */
    let now = -1;
    const mark = () => {
      let k = -1; parts.forEach((p, i) => { if (v.currentTime + 0.3 >= p[0]) k = i; });
      if (v.ended || (!v.currentTime && v.paused)) k = -1;
      if (k === now) return; now = k;
      chips.forEach((c, i) => { if (i === k) c.setAttribute('aria-current', 'true'); else c.removeAttribute('aria-current'); });
      heads.forEach((h, i) => h.classList.toggle('on', i === k));
    };
    v.addEventListener('timeupdate', mark); v.addEventListener('seeked', mark); v.addEventListener('ended', () => { now = -2; mark(); });

    /* one sound at a time */
    v.addEventListener('play', () => {
      if (AUDIO && !AUDIO.paused) AUDIO.pause();
      clipsAll().forEach(x => { if (x !== v && !x.paused) x.pause(); });
    });
    if (AUDIO && !clipHook) { clipHook = true; AUDIO.addEventListener('play', () => clipsAll().forEach(x => { if (!x.paused) x.pause(); })); }

    /* a video that does not load (no internet, the file is missing) is said plainly: never a blank box */
    let slow = 0;
    const say = t => { note.textContent = t; note.hidden = !t; };
    v.addEventListener('waiting', () => { clearTimeout(slow); slow = setTimeout(() => say('The video is slow to load. Check your internet connection.'), 5000); });
    ['playing', 'canplay', 'pause', 'ended'].forEach(ev => v.addEventListener(ev, () => { clearTimeout(slow); if (ev !== 'pause') say(''); }));
    v.addEventListener('error', () => { clearTimeout(slow); say('The video did not load. Check your internet connection, then press play again. You can still read its words below.'); });
    return n;
  };

  R.videoNode = function (b) {
    b = Object.assign({ start: 0 }, b);                                        // a video may have no end (a whole video)
    const part = b.end ? `from ${mmss(b.start)} to ${mmss(b.end)}` : b.start ? `from ${mmss(b.start)}` : 'the video';
    const n = el('div', 'src video');
    n.append(el('div', 'meta', `Video · ${b.channel || 'YouTube'}`), el('h3', '', b.title), el('p', 'hint', `Watch ${part}.`));
    const watchUrl = `https://www.youtube.com/watch?v=${b.id}&t=${b.start}s`;
    const box = el('div', 'video'); const f = document.createElement('iframe');
    const origin = /^https?:/.test(location.protocol) ? '&origin=' + encodeURIComponent(location.origin) : '';
    f.src = `https://www.youtube-nocookie.com/embed/${b.id}?start=${b.start}${b.end ? '&end=' + b.end : ''}&rel=0&modestbranding=1&playsinline=1&enablejsapi=1${origin}`;
    f.title = b.title; f.loading = 'lazy'; f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen');
    box.append(f);
    const note = el('p', 'v-note'); note.setAttribute('role', 'status'); note.hidden = true;
    n.append(box, note);
    const tools = el('div', 'vtools');
    const big = el('button', 'btn small ghost vbig', 'Larger view'); big.type = 'button'; big.setAttribute('aria-expanded', 'false');
    big.addEventListener('click', () => R.theatre(n, !n.classList.contains('theatre')));
    const yt = el('a', 'vyt', 'Open on YouTube'); yt.href = watchUrl; yt.target = '_blank'; yt.rel = 'noopener noreferrer'; yt.insertAdjacentHTML('beforeend', ' ' + ICON.out);
    tools.append(big, yt); n.append(tools);
    if (b.look) { const look = el('div', 'look'); look.append(el('b', '', 'Look and listen for: ')); look.append(K.rich ? K.rich(b.look) : document.createTextNode(b.look)); n.append(look); }

    /* An embed that cannot play: YouTube tells the page (error 100, 101, 150 ...) when the player is asked to listen. */
    let heard = false, failed = false, timer = 0;
    const fail = why => {
      if (failed) return; failed = true; clearTimeout(timer);
      if (n.classList.contains('theatre')) R.theatre(n, false);
      const card = el('div', 'v-fail'); card.setAttribute('role', 'status');
      card.append(el('b', '', 'This video cannot be played here.'), el('p', '', why || 'Some videos are not allowed to play inside other websites, or the internet is too slow right now.'));
      const a = el('a', 'btn primary', 'Watch it on YouTube'); a.href = watchUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.insertAdjacentHTML('beforeend', ' ' + ICON.out);
      card.append(a, el('p', 'hint', `Opens in a new tab. Watch ${part}, then come back to this tab to carry on.`));
      box.replaceWith(card); big.hidden = true; yt.hidden = true; note.hidden = true;
    };
    const onMsg = e => {
      if (e.source !== f.contentWindow) return;
      if (!/(^|\.)youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname)) return;
      let d = e.data; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
      if (!d || typeof d !== 'object') return;
      heard = true; note.hidden = true; clearTimeout(timer);
      if (d.event === 'onError') fail();
    };
    window.addEventListener('message', onMsg);
    f.addEventListener('load', () => {
      try { f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: b.id, channel: 'widget' }), 'https://www.youtube-nocookie.com'); } catch (e) { /* none */ }
      timer = setTimeout(() => { if (!heard && !failed) { note.textContent = 'The video is slow to start. Check your internet connection, or use "Open on YouTube".'; note.hidden = false; } }, 12000);
    });
    return n;
  };

  window.Reader = R;
})();
