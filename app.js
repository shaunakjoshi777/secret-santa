/* Secret Santa — all client-side. No server, no database.
 * Each person's match is encoded into the #fragment of their private link.
 * The fragment never leaves the browser (it isn't sent to the web host). */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const STORE = 'secret-santa-v1';
  const KEY = new TextEncoder().encode('north-pole-elves-2026');

  /* ---------------- Encoding (light obfuscation so the link isn't readable at a glance) ---------------- */
  function encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = '';
    bytes.forEach((b, i) => { bin += String.fromCharCode(b ^ KEY[i % KEY.length]); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const bin = atob(str);
    const bytes = Uint8Array.from(bin, (c, i) => c.charCodeAt(0) ^ KEY[i % KEY.length]);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  /* ---------------- Helpers ---------------- */
  const uid = () => Math.random().toString(36).slice(2, 9);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Digits only, with country code. 10-digit numbers are assumed Indian.
  function normalizePhone(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    if (d.length === 10) d = '91' + d;
    return d;
  }
  function prettyPhone(digits) {
    if (digits.startsWith('91') && digits.length === 12) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
    return '+' + digits;
  }
  function prettyDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
  }

  /* ---------------- The draw ----------------
   * First try to make one big loop (A→B→C→…→A) so there are no mutual pairs.
   * If exclusions make that impossible, fall back to any valid assignment. */
  function drawNames(ids, exclusions) {
    const n = ids.length;
    const banned = new Set(exclusions.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
    const ok = (g, r) => g !== r && !banned.has(`${g}|${r}`);

    for (let t = 0; t < 4000; t++) {
      const s = shuffle(ids);
      if (s.every((g, i) => ok(g, s[(i + 1) % n]))) {
        return Object.fromEntries(s.map((g, i) => [g, s[(i + 1) % n]]));
      }
    }
    const order = shuffle(ids), used = new Set(), res = {};
    const bt = i => {
      if (i === n) return true;
      const g = order[i];
      for (const r of shuffle(ids)) {
        if (!used.has(r) && ok(g, r)) {
          used.add(r); res[g] = r;
          if (bt(i + 1)) return true;
          used.delete(r); delete res[g];
        }
      }
      return false;
    };
    return bt(0) ? res : null;
  }

  /* ================================================================
   * ORGANISER
   * ================================================================ */
  const blank = () => ({ id: uid(), name: '', phone: '', address: '' });
  let state = load() || {
    event: { group: '', budget: '', deadline: '' },
    people: [blank(), blank(), blank()],
    exclusions: [],
    draw: null,       // { assignments: {giverId: receiverId}, sent: {id: true} }
    baseUrl: ''
  };

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* private mode etc. */ }
  }

  function initOrganiser() {
    $('#organiser').hidden = false;
    const ev = state.event;
    $('#groupName').value = ev.group;
    $('#budget').value = ev.budget;
    $('#deadline').value = ev.deadline;
    ['groupName', 'budget', 'deadline'].forEach(id => {
      $('#' + id).addEventListener('input', e => {
        const key = { groupName: 'group', budget: 'budget', deadline: 'deadline' }[id];
        state.event[key] = e.target.value;
        save();
      });
    });

    $('#addPerson').addEventListener('click', () => {
      state.people.push(blank());
      save(); renderPeople();
      const rows = $$('.person');
      $('.p-name', rows[rows.length - 1]).focus();
    });

    $('#addExcl').addEventListener('click', () => {
      const a = $('#exclA').value, b = $('#exclB').value;
      if (!a || !b) return toast('Add some names first');
      if (a === b) return toast('Pick two different people');
      if (state.exclusions.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return toast('That rule already exists');
      state.exclusions.push([a, b]);
      save(); renderExclusions();
    });

    $('#drawBtn').addEventListener('click', doDraw);
    $('#editBtn').addEventListener('click', () => {
      if (!confirm('Going back will throw away this draw. Any links you’ve already sent will stop matching. Continue?')) return;
      state.draw = null; save(); showSetup();
    });
    $('#redrawBtn').addEventListener('click', () => {
      const anySent = state.draw && Object.keys(state.draw.sent).length;
      if (anySent && !confirm('You’ve already sent some links. Redrawing makes new matches, so you’ll need to resend links to everyone. Redraw?')) return;
      doDraw();
    });
    $('#baseUrl').addEventListener('input', e => { state.baseUrl = e.target.value.trim(); save(); renderSendList(); });

    renderPeople();
    state.draw ? showResults() : showSetup();
  }

  function renderPeople() {
    const box = $('#people');
    box.innerHTML = state.people.map((p, i) => `
      <div class="person" data-id="${p.id}">
        <span class="p-idx">${i + 1}</span>
        <input class="p-name" type="text" placeholder="Name" value="${esc(p.name)}" data-f="name" maxlength="40" aria-label="Name">
        <input class="p-phone" type="tel" placeholder="WhatsApp number" value="${esc(p.phone)}" data-f="phone" inputmode="tel" aria-label="WhatsApp number">
        <textarea class="p-addr" placeholder="Full address with PIN code" data-f="address" rows="2" aria-label="Address">${esc(p.address)}</textarea>
        <button class="p-del" type="button" title="Remove" aria-label="Remove ${esc(p.name || 'person')}">✕</button>
      </div>`).join('');

    $$('.person', box).forEach(row => {
      const id = row.dataset.id;
      const person = state.people.find(p => p.id === id);
      $$('[data-f]', row).forEach(inp => inp.addEventListener('input', () => {
        person[inp.dataset.f] = inp.value;
        inp.classList.remove('invalid');
        save();
        if (inp.dataset.f === 'name') { renderExclusionSelects(); renderExclusions(); updateCount(); }
      }));
      $('.p-del', row).addEventListener('click', () => {
        state.people = state.people.filter(p => p.id !== id);
        state.exclusions = state.exclusions.filter(([a, b]) => a !== id && b !== id);
        save(); renderPeople();
      });
    });
    updateCount();
    renderExclusionSelects();
    renderExclusions();
  }

  function updateCount() {
    const n = state.people.filter(p => p.name.trim()).length;
    $('#peopleCount').textContent = `${n} ${n === 1 ? 'person' : 'people'}`;
  }

  function renderExclusionSelects() {
    const named = state.people.filter(p => p.name.trim());
    const opts = named.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    ['#exclA', '#exclB'].forEach((sel, k) => {
      const el = $(sel), prev = el.value;
      el.innerHTML = opts || '<option value="">(add names above)</option>';
      if (named.some(p => p.id === prev)) el.value = prev;
      else if (named[k]) el.value = named[k].id;
    });
  }

  function renderExclusions() {
    const name = id => state.people.find(p => p.id === id)?.name || '?';
    $('#exclList').innerHTML = state.exclusions.map(([a, b], i) =>
      `<li>${esc(name(a))} <span class="excl-x">✕</span> ${esc(name(b))}<button type="button" data-i="${i}" aria-label="Remove rule">×</button></li>`).join('');
    $$('#exclList button').forEach(btn => btn.addEventListener('click', () => {
      state.exclusions.splice(+btn.dataset.i, 1);
      save(); renderExclusions();
    }));
  }

  function validate() {
    $$('.invalid').forEach(el => el.classList.remove('invalid'));
    const errs = [];
    // drop completely empty rows silently
    state.people = state.people.filter(p => p.name.trim() || p.phone.trim() || p.address.trim());
    renderPeople();

    const rows = $$('.person');
    const seen = new Set();
    state.people.forEach((p, i) => {
      const row = rows[i];
      const nm = p.name.trim().toLowerCase();
      if (!nm) { errs.push(`Person ${i + 1} needs a name.`); $('.p-name', row).classList.add('invalid'); }
      else if (seen.has(nm)) { errs.push(`“${p.name.trim()}” is listed twice. Add a surname or initial so they’re different.`); $('.p-name', row).classList.add('invalid'); }
      seen.add(nm);
      const d = normalizePhone(p.phone);
      if (d.length < 11 || d.length > 15) { errs.push(`${p.name.trim() || 'Person ' + (i + 1)}’s phone number doesn’t look right.`); $('.p-phone', row).classList.add('invalid'); }
      if (p.address.trim().length < 8) { errs.push(`${p.name.trim() || 'Person ' + (i + 1)} needs a delivery address.`); $('.p-addr', row).classList.add('invalid'); }
    });
    if (state.people.length < 3) errs.unshift('You need at least 3 people for Secret Santa.');
    return errs;
  }

  function doDraw() {
    const errBox = $('#formError');
    const errs = validate();
    if (errs.length) {
      errBox.innerHTML = errs.slice(0, 5).map(esc).join('<br>') + (errs.length > 5 ? `<br>…and ${errs.length - 5} more` : '');
      errBox.hidden = false;
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const assignments = drawNames(state.people.map(p => p.id), state.exclusions);
    if (!assignments) {
      errBox.textContent = 'With those exclusions, there’s no way to match everyone. Try removing a rule or two.';
      errBox.hidden = false;
      return;
    }
    errBox.hidden = true;
    state.draw = { assignments, sent: {} };
    save();
    confetti(120);
    showResults();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showSetup() {
    $('#setup').hidden = false;
    $('#results').hidden = true;
  }

  function showResults() {
    $('#setup').hidden = true;
    $('#results').hidden = false;
    const local = location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname);
    $('#baseUrlBox').hidden = !local;
    $('#baseUrl').value = state.baseUrl || '';
    renderSendList();
  }

  function baseLink() {
    let b = (state.baseUrl || '').trim();
    if (!b) b = location.href.split('#')[0];
    return b.split('#')[0];
  }

  function linkFor(giver) {
    const r = state.people.find(p => p.id === state.draw.assignments[giver.id]);
    const ev = state.event;
    const payload = {
      v: 1,
      g: giver.name.trim(),
      n: r.name.trim(),
      p: normalizePhone(r.phone),
      a: r.address.trim(),
      grp: ev.group.trim(),
      b: ev.budget.trim(),
      d: ev.deadline
    };
    return `${baseLink()}#s=${encode(payload)}`;
  }

  function messageFor(giver) {
    const ev = state.event;
    const lines = [
      `🎅 Ho ho ho, ${giver.name.trim()}!`,
      '',
      `The ${ev.group.trim() ? ev.group.trim() + ' ' : ''}Secret Santa names have been drawn. Open your private link to see who you’re gifting and where to send it (keep it secret! 🤫):`,
      linkFor(giver),
    ];
    if (ev.budget.trim() || ev.deadline) lines.push('');
    if (ev.budget.trim()) lines.push(`💰 Budget: ${ev.budget.trim()}`);
    if (ev.deadline) lines.push(`📅 Send your gift by: ${prettyDate(ev.deadline)}`);
    lines.push('', 'Merry Christmas! 🎄');
    return lines.join('\n');
  }

  function renderSendList() {
    const sent = state.draw.sent;
    $('#sendList').innerHTML = state.people.map(p => {
      const d = normalizePhone(p.phone);
      return `
      <li class="send-item ${sent[p.id] ? 'sent' : ''}" data-id="${p.id}">
        <div class="send-who"><strong>${esc(p.name.trim())}</strong><small>${esc(prettyPhone(d))}</small></div>
        <div class="send-actions">
          <a class="btn btn-wa btn-sm" data-act="wa" target="_blank" rel="noopener"
             href="https://wa.me/${d}?text=${encodeURIComponent(messageFor(p))}">WhatsApp</a>
          <a class="btn btn-ghost btn-sm" data-act="sms" href="sms:+${d}?&body=${encodeURIComponent(messageFor(p))}">SMS</a>
          <button class="btn btn-ghost btn-sm" data-act="copy" type="button">Copy</button>
        </div>
      </li>`;
    }).join('');

    $$('.send-item').forEach(li => {
      const id = li.dataset.id;
      const person = state.people.find(p => p.id === id);
      const mark = () => { state.draw.sent[id] = true; save(); li.classList.add('sent'); updateSent(); };
      $('[data-act="wa"]', li).addEventListener('click', mark);
      $('[data-act="sms"]', li).addEventListener('click', mark);
      $('[data-act="copy"]', li).addEventListener('click', async () => {
        await copyText(messageFor(person));
        mark(); toast(`Copied ${person.name.trim()}’s message`);
      });
    });
    updateSent();
  }

  function updateSent() {
    const n = Object.keys(state.draw.sent).length, total = state.people.length;
    $('#sentCount').textContent = n === total ? '🎉 All sent!' : `${n} of ${total} sent`;
  }

  /* ================================================================
   * REVEAL
   * ================================================================ */
  function initReveal(code) {
    $('#reveal').hidden = false;
    let data;
    try { data = decode(code); if (!data || !data.n) throw 0; }
    catch { $('#gift').hidden = true; $('#badLink').hidden = false; return; }

    document.title = `Secret Santa · ${data.g}`;
    $('#rvGroup').textContent = data.grp ? `✦ ${data.grp} Secret Santa ✦` : '✦ Secret Santa ✦';
    $('#rvHello').textContent = `Hi ${data.g}!`;
    $('#rvName').textContent = data.n;
    const phone = $('#rvPhone');
    phone.textContent = prettyPhone(data.p);
    phone.href = `tel:+${data.p}`;
    $('#rvAddress').textContent = data.a;
    $('#rvBudget').textContent = data.b;
    $('#rvBudgetWrap').hidden = !data.b;
    $('#rvDeadline').textContent = prettyDate(data.d);
    $('#rvDeadlineWrap').hidden = !data.d;
    if (!data.b && !data.d) $('.match-meta').hidden = true;

    $('#gift').addEventListener('click', () => {
      const g = $('#gift');
      g.classList.add('open');
      confetti(160);
      setTimeout(() => { g.hidden = true; $('#matchCard').hidden = false; }, 900);
    });

    $$('.copy').forEach(btn => btn.addEventListener('click', async () => {
      const el = $('#' + btn.dataset.copy);
      await copyText(btn.dataset.copy === 'rvPhone' ? '+' + data.p : el.textContent);
      toast(btn.dataset.copy === 'rvPhone' ? 'Phone number copied' : 'Address copied');
    }));
  }

  /* ================================================================
   * DECOR: snow, lights, confetti, music
   * ================================================================ */
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function snow() {
    const c = $('#snow'), ctx = c.getContext('2d');
    let W, H, flakes;
    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = innerWidth; H = innerHeight;
      c.width = W * dpr; c.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = reduceMotion ? 0 : Math.round(Math.min(160, W / 8));
      flakes = Array.from({ length: count }, () => ({
        x: Math.random() * W, y: Math.random() * H,
        r: Math.random() * 2.6 + .8,
        s: Math.random() * .7 + .3,
        w: Math.random() * Math.PI * 2,
        o: Math.random() * .5 + .4
      }));
    };
    resize();
    addEventListener('resize', resize);
    (function tick() {
      ctx.clearRect(0, 0, W, H);
      for (const f of flakes) {
        f.y += f.s; f.w += .01; f.x += Math.sin(f.w) * .4;
        if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
        ctx.beginPath();
        ctx.fillStyle = `rgba(255,255,255,${f.o})`;
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    })();
  }

  function lights() {
    const host = $('#lights');
    const colors = ['#ff4d5a', '#ffd34d', '#4ddb85', '#4db8ff', '#ff8ad8'];
    const draw = () => {
      const W = innerWidth, gap = 56, n = Math.ceil(W / gap) + 1;
      let path = 'M0 6';
      let bulbs = '';
      for (let i = 0; i < n; i++) {
        const x0 = i * gap, x1 = x0 + gap;
        path += ` Q ${x0 + gap / 2} 34 ${x1} 6`;
        const bx = x0 + gap / 2, by = 20;
        const col = colors[i % colors.length];
        bulbs += `<g style="color:${col}">
          <rect x="${bx - 3}" y="${by - 2}" width="6" height="6" rx="1" fill="#2a3a33"/>
          <ellipse class="bulb" cx="${bx}" cy="${by + 12}" rx="6" ry="9" fill="${col}" style="animation-delay:${(i % 5) * .45}s"/>
        </g>`;
      }
      host.innerHTML = `<svg viewBox="0 0 ${W} 64" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#1d2b25" stroke-width="2.5"/>${bulbs}</svg>`;
    };
    draw();
    addEventListener('resize', draw);
  }

  function confetti(count) {
    if (reduceMotion) return;
    const host = $('#confetti');
    const colors = ['#c0262f', '#e9b949', '#2e6b4f', '#fbf5e9', '#ff8ad8', '#4db8ff'];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'confetto';
      el.style.left = Math.random() * 100 + 'vw';
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--dx', (Math.random() - .5) * 200 + 'px');
      el.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
      el.style.animationDuration = 2.2 + Math.random() * 2 + 's';
      el.style.animationDelay = Math.random() * .4 + 's';
      host.appendChild(el);
      el.addEventListener('animationend', () => el.remove());
    }
  }

  /* Jingle Bells (public domain), synthesised as little sleigh-bell tones. */
  const music = (() => {
    const N = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, C5: 523.25 };
    const tune = [
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', .5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', .5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', .5], ['E4', .5],
      ['E4', 1], ['D4', 1], ['D4', 1], ['E4', 1], ['D4', 2], ['G4', 2],
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', .5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', .5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', .5], ['E4', .5],
      ['G4', 1], ['G4', 1], ['F4', 1], ['D4', 1], ['C4', 4], [null, 2]
    ];
    const beat = 0.24;
    let ctx = null, timer = null;

    function bell(t, f, dur) {
      const out = ctx.createGain();
      out.gain.setValueAtTime(0.0001, t);
      out.gain.exponentialRampToValueAtTime(0.22, t + 0.01);
      out.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.25) + 0.35);
      out.connect(ctx.destination);
      [[1, 'triangle', 1], [2, 'sine', .35], [3.01, 'sine', .12]].forEach(([mult, type, vol]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type; o.frequency.value = f * mult;
        g.gain.value = vol;
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + dur + 0.5);
      });
    }
    function playLoop() {
      let t = ctx.currentTime + 0.08;
      for (const [note, beats] of tune) {
        const d = beats * beat;
        if (note) bell(t, N[note], d);
        t += d;
      }
      const total = tune.reduce((s, [, b]) => s + b, 0) * beat;
      timer = setTimeout(playLoop, total * 1000);
    }
    return {
      start() { ctx = new (window.AudioContext || window.webkitAudioContext)(); playLoop(); },
      stop() { clearTimeout(timer); if (ctx) ctx.close(); ctx = null; },
      get on() { return !!ctx; }
    };
  })();

  function initMusic() {
    const btn = $('#musicBtn');
    btn.addEventListener('click', () => {
      if (music.on) music.stop(); else music.start();
      btn.setAttribute('aria-pressed', music.on);
      $('.music-label', btn).textContent = music.on ? 'Music on' : 'Music off';
    });
  }

  /* ---------------- Boot ---------------- */
  snow();
  lights();
  initMusic();
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)/);
  if (m) initReveal(m[1]); else initOrganiser();
  addEventListener('hashchange', () => location.reload());
})();
