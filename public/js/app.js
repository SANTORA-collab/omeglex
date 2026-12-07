(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const SITE = document.body.dataset.site || 'OmegleX';
  const DICT = window.I18N;
  const IS_LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
  // Developer helper: http://localhost:3000/?fakecam uses an animated fake camera.
  const FAKE_CAM = IS_LOCAL && new URLSearchParams(location.search).has('fakecam');
  const FINE_POINTER = matchMedia('(pointer: fine)').matches;

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem('sm_' + k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('sm_' + k, JSON.stringify(v));
      } catch {
        /* private mode */
      }
    },
  };

  function getDeviceId() {
    if (FAKE_CAM) {
      // Local testing: each tab acts as a different person.
      let tabId = sessionStorage.getItem('sm_tab_device');
      if (!tabId) sessionStorage.setItem('sm_tab_device', (tabId = crypto.randomUUID()));
      return tabId;
    }
    let id = store.get('device', null);
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(id)) {
      id = crypto.randomUUID
        ? crypto.randomUUID()
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      store.set('device', id);
    }
    return id;
  }

  // ---------------------------------------------------------------- i18n
  const detectLang = () => {
    const n = (navigator.language || '').toLowerCase();
    if (n.startsWith('fr')) return 'fr';
    if (n.startsWith('ar')) return 'ar';
    return 'en';
  };
  // Each language has its own home page address (/, /fr, /ar) for search
  // engines. Opening /fr or /ar picks that language.
  const PATH_LANG = { '/fr': 'fr', '/ar': 'ar' };
  const homePath = () => (lang === 'en' ? '/' : '/' + lang);
  let lang = PATH_LANG[location.pathname] || store.get('lang', null);
  if (!DICT[lang]) lang = detectLang();
  if (PATH_LANG[location.pathname]) store.set('lang', lang);
  const t = (k) => ((DICT[lang] && DICT[lang][k]) || DICT.en[k] || k).replace('{site}', SITE);

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = DICT[lang].dir || 'ltr';
    document.title = t('seoTitle');
    $$('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
    $$('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
    $$('[data-i18n-title]').forEach((el) => {
      el.title = t(el.dataset.i18nTitle);
      el.setAttribute('aria-label', el.title);
    });
    $('#langSelect').value = lang;
    renderCountries();
    refreshStatusText();
    if (S.partner) renderPartner();
    if ($('#chatIntro')) renderIntro();
  }

  // ---------------------------------------------------------------- countries
  // Every country (ISO codes); names are translated by the browser.
  const COUNTRIES = (
    'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL ' +
    'CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN ' +
    'GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY ' +
    'MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PS PA PG PY PE PH ' +
    'PL PT PR QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK SD SR SE CH SY TW TJ ' +
    'TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW XK'
  ).split(' ');
  const flag = (cc) => (cc ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '🌍');
  // Windows shows emoji flags as two letters ("MA"), so flags are images
  // (public/vendor/flags, from flag-icons); emoji only in the <select> elsewhere.
  const EMOJI_FLAGS = !/Windows NT/i.test(navigator.userAgent);
  const flagSrc = (cc) => `/vendor/flags/${cc.toLowerCase()}.svg`;
  function flagEl(cc) {
    if (!cc || !COUNTRIES.includes(cc)) {
      const s = document.createElement('span');
      s.className = 'globe';
      s.textContent = '🌍';
      s.setAttribute('aria-hidden', 'true');
      return s;
    }
    const img = document.createElement('img');
    img.className = 'flag-img';
    img.src = flagSrc(cc);
    img.alt = '';
    img.width = 24;
    img.height = 18;
    img.decoding = 'async';
    return img;
  }
  function countryName(cc) {
    try {
      return new Intl.DisplayNames([lang], { type: 'region' }).of(cc);
    } catch {
      return cc;
    }
  }
  function renderCountries() {
    const sel = $('#countrySelect');
    sel.innerHTML = '';
    sel.add(new Option(t('countryOther'), ''));
    COUNTRIES.map((cc) => ({ cc, name: countryName(cc) }))
      .sort((a, b) => a.name.localeCompare(b.name, lang))
      .forEach(({ cc, name }) => sel.add(new Option(EMOJI_FLAGS ? `${flag(cc)} ${name}` : name, cc)));
    sel.value = prefs.country;
    renderMyFlag();
  }
  function renderMyFlag() {
    const img = $('#myFlag');
    if (prefs.country) img.src = flagSrc(prefs.country);
    img.classList.toggle('hidden', !prefs.country);
  }

  // ---------------------------------------------------------------- prefs
  const prefs = {
    interests: (Array.isArray(store.get('interests', [])) ? store.get('interests', []) : [])
      .filter((s) => typeof s === 'string')
      .slice(0, 5),
    gender: ['m', 'f', 'x'].includes(store.get('gender', 'x')) ? store.get('gender', 'x') : 'x',
    country: COUNTRIES.includes(store.get('country', '')) ? store.get('country', '') : '',
    name: typeof store.get('name', '') === 'string' ? store.get('name', '').slice(0, 20) : '',
  };
  const savePrefs = () => {
    store.set('interests', prefs.interests);
    store.set('gender', prefs.gender);
    store.set('country', prefs.country);
    store.set('name', prefs.name);
  };

  function renderChips() {
    const wrap = $('#chips');
    wrap.innerHTML = '';
    prefs.interests.forEach((it, i) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = it;
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.setAttribute('aria-label', 'remove ' + it);
      x.addEventListener('click', () => {
        prefs.interests.splice(i, 1);
        savePrefs();
        renderChips();
      });
      chip.appendChild(x);
      wrap.appendChild(chip);
    });
    $('#interestInput').disabled = prefs.interests.length >= 5;
  }
  function addInterest(raw) {
    const v = String(raw || '')
      .replace(/,/g, ' ')
      .trim()
      .toLowerCase()
      .slice(0, 24);
    if (!v || prefs.interests.includes(v) || prefs.interests.length >= 5) return;
    prefs.interests.push(v);
    savePrefs();
    renderChips();
  }
  function renderGender() {
    $$('#genderPills button').forEach((b) => {
      const on = b.dataset.gender === prefs.gender;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
      b.setAttribute('role', 'radio');
    });
  }

  // ---------------------------------------------------------------- ui helpers
  let toastTimer = null;
  function toast(msg, ms = 3500) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }
  const openModal = (id) => $('#' + id).classList.remove('hidden');
  const closeModal = (id) => $('#' + id).classList.add('hidden');
  const openModals = () => $$('.modal:not(.hidden)');

  function setOnline(n) {
    if (typeof n === 'number') $('#onlineCount').textContent = n.toLocaleString(lang === 'ar' ? 'ar-MA' : lang);
  }

  function showView(v) {
    $('#landing').classList.toggle('hidden', v !== 'landing');
    $('#chat').classList.toggle('hidden', v !== 'chat');
    document.body.classList.toggle('in-chat', v === 'chat');
  }

  const log = () => $('#chatLog');
  function scrollLog() {
    const el = log();
    el.scrollTop = el.scrollHeight;
  }
  function sys(text, strong) {
    const d = document.createElement('div');
    d.className = 'sys' + (strong ? ' strong' : '');
    d.textContent = text;
    log().appendChild(d);
    scrollLog();
    return d;
  }
  function addMsg(who, text) {
    const d = document.createElement('div');
    d.className = 'msg ' + who;
    d.textContent = text;
    log().appendChild(d);
    scrollLog();
  }
  const clearLog = () => (log().innerHTML = '');

  // Rules shown at the bottom of an empty text chat until someone is found.
  function renderIntro() {
    const box = document.createElement('div');
    box.className = 'chat-intro';
    box.id = 'chatIntro';
    const p = (cls, text) => {
      const el = document.createElement('p');
      if (cls) el.className = cls;
      if (text) el.textContent = text;
      return el;
    };
    const title = p('intro-title', S.status === 'searching' ? t('searching') : t('pressStart'));
    const age = p('intro-age');
    const pill = document.createElement('span');
    pill.className = 'pill-18';
    pill.textContent = '18+';
    const ageText = document.createElement('b');
    ageText.textContent = t('must18short');
    age.append(pill, ageText);
    box.append(title, age, p('', t('r2')), p('', t('r3')), p('', t('r5')), p('intro-warn', t('banWarn')));
    const old = $('#chatIntro');
    if (old) old.replaceWith(box);
    else log().appendChild(box);
    scrollLog();
  }
  function showTyping(on) {
    if (on) $('#typingText').textContent = S.partner && S.partner.name ? withName('typingName') : t('typing');
    $('#typing').classList.toggle('hidden', !on);
    if (on) scrollLog();
  }

  // ---------------------------------------------------------------- partner
  // Name and country of the person you're talking to (both sent by the
  // server after cleaning; the name is what they typed on the home page).
  const partnerName = () => (S.partner && S.partner.name) || t('stranger');
  const withName = (key, name = partnerName()) => t(key).replace('{name}', () => name);
  const partnerWhere = () => (S.partner.country ? countryName(S.partner.country) : t('noCountry'));

  function renderPartner() {
    const p = S.partner;
    // Video: badge on the partner's video.
    const badge = $('#partnerCountry');
    badge.replaceChildren(flagEl(p.country), document.createTextNode(partnerName()));
    badge.title = partnerWhere();
    badge.classList.remove('hidden');
    // Text: bar above the messages.
    $('#partnerBarFlag').replaceChildren(flagEl(p.country));
    $('#partnerBarName').textContent = partnerName();
    $('#partnerBarCountry').textContent = partnerWhere();
    $('#partnerBar').classList.remove('hidden');
  }

  function sysPartner() {
    const d = document.createElement('div');
    d.className = 'sys with-flag';
    const label = document.createElement('span');
    label.textContent = `${partnerName()} · ${partnerWhere()}`;
    d.append(flagEl(S.partner.country), label);
    log().appendChild(d);
    scrollLog();
  }

  // ---------------------------------------------------------------- state
  const S = {
    mode: null, // 'video' | 'text'
    status: 'idle', // 'idle' | 'searching' | 'connected'
    active: false, // the user wants to be chatting
    banned: false,
    socket: null,
    local: null,
    iceServers: null,
    pairId: null,
    partner: null, // { name, country } while matched
    peer: null, // { pc, remoteSet, queue }
    early: [], // signals that arrived before the peer was created
    connectTimer: null,
    searchTimer: null,
    typingTimer: null,
    typingSent: false,
    selfTimer: null,
    searchLine: null, // the "Looking for someone…" line, removed on Stop
  };

  function setStatus(st, overlayText) {
    S.status = st;
    const ov = $('#remoteOverlay');
    ov.classList.toggle('loading', st !== 'idle');
    ov.classList.toggle('hidden', false);
    $('#remoteStatus').textContent = overlayText || (st === 'searching' ? t('searching') : st === 'connected' ? t('connecting') : t('pressStart'));
    // The message box stays usable all the time: you can write before
    // anyone is found and send it once you're connected.
    $('#stopBtn').disabled = st === 'idle';
    $('#nextLabel').textContent = st === 'idle' ? t('start') : st === 'searching' ? t('stop') : t('next');
    const introTitle = $('#chatIntro .intro-title');
    if (introTitle) introTitle.textContent = st === 'searching' ? t('searching') : t('pressStart');
  }
  function refreshStatusText() {
    if (S.mode) setStatus(S.status);
    else $('#nextLabel').textContent = t('next');
  }

  // ---------------------------------------------------------------- media
  function fakeStream() {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const g = c.getContext('2d');
    const hue = Math.floor(Math.random() * 360);
    let f = 0;
    setInterval(() => {
      f += 2;
      const grd = g.createLinearGradient(0, 0, 640, 480);
      grd.addColorStop(0, `hsl(${(hue + f) % 360} 80% 55%)`);
      grd.addColorStop(1, `hsl(${(hue + f + 140) % 360} 80% 45%)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, 640, 480);
      g.fillStyle = '#fff';
      g.font = 'bold 40px sans-serif';
      g.fillText('FAKE CAM', 40, 220);
      g.fillText(new Date().toLocaleTimeString(), 40, 280);
    }, 100);
    const stream = c.captureStream(15);
    try {
      const ac = new AudioContext();
      const dst = ac.createMediaStreamDestination();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(dst);
      osc.start();
      stream.addTrack(dst.stream.getAudioTracks()[0]);
    } catch {
      /* video only */
    }
    return stream;
  }

  async function ensureLocal() {
    if (S.local) return true;
    try {
      S.local = FAKE_CAM
        ? fakeStream()
        : await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
      $('#localVideo').srcObject = S.local;
      updateMic();
      Guard.watchLocal($('#localVideo'), onSelfFlag);
      return true;
    } catch (e) {
      console.warn('[media]', e);
      openModal('camModal');
      return false;
    }
  }

  function releaseLocal() {
    Guard.stopLocal();
    if (S.local) S.local.getTracks().forEach((tr) => tr.stop());
    S.local = null;
    $('#localVideo').srcObject = null;
  }

  function updateMic() {
    const a = S.local && S.local.getAudioTracks()[0];
    $('#micBtn').classList.toggle('off', !!a && !a.enabled);
  }

  async function loadIce() {
    if (S.iceServers) return;
    try {
      const r = await fetch('/api/ice');
      S.iceServers = (await r.json()).iceServers;
    } catch {
      S.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    }
  }

  // ---------------------------------------------------------------- socket
  function connect() {
    if (S.socket) {
      if (!S.socket.connected) S.socket.connect();
      return;
    }
    const sock = io({ auth: { deviceId: getDeviceId() }, transports: ['websocket', 'polling'] });
    S.socket = sock;

    sock.on('connect', () => {
      if (S.active) find();
    });
    sock.on('connect_error', (err) => {
      if (err && err.message === 'banned') {
        showBanned(err.data);
      } else if (err && err.message === 'too_many') {
        toast(t('tooMany'), 6000);
      }
    });
    sock.on('disconnect', () => {
      if (S.banned || !S.active) return;
      closePeer();
      S.pairId = null;
      setStatus('searching');
      sys(t('connLost'));
    });
    sock.on('online', setOnline);
    sock.on('matched', onMatched);
    sock.on('signal', onSignal);
    sock.on('msg', (m) => {
      if (!m || m.pairId !== S.pairId) return;
      showTyping(false);
      addMsg('them', m.text);
    });
    sock.on('typing', (m) => {
      if (m && m.pairId === S.pairId) showTyping(!!m.on);
    });
    sock.on('partner_left', (m) => {
      if (m && m.pairId === S.pairId) onPartnerLeft();
    });
    sock.on('banned', showBanned);
  }

  function find() {
    clearTimeout(S.searchTimer);
    S.active = true;
    closePeer();
    S.pairId = null;
    setStatus('searching');
    if (!S.socket) return connect(); // 'connect' handler calls find()
    if (!S.socket.connected) return S.socket.connect();
    // The rules card already says "Looking for someone…".
    if (S.searchLine) S.searchLine.remove();
    S.searchLine = $('#chatIntro') ? null : sys(t('searching'));
    S.socket.emit('find', {
      mode: S.mode,
      interests: prefs.interests,
      name: prefs.name,
      gender: prefs.gender,
      country: prefs.country,
    });
  }

  function findSoon(ms) {
    clearTimeout(S.searchTimer);
    S.searchTimer = setTimeout(() => {
      if (S.active && !S.pairId && !S.banned) find();
    }, ms);
  }

  function onMatched(m) {
    clearTimeout(S.searchTimer);
    S.pairId = m.pairId;
    S.typingSent = false;
    clearLog();
    setStatus('connected');
    if (S.mode === 'text') $('#remoteOverlay').classList.add('hidden');
    S.partner = {
      name: typeof m.name === 'string' ? m.name.slice(0, 20) : '',
      country: COUNTRIES.includes(m.country) ? m.country : '',
    };
    sys(S.partner.name ? withName('connectedName') : t('connected'), true);
    sysPartner();
    renderPartner();
    if (Array.isArray(m.common) && m.common.length) sys(`${t('commonInterests')} ${m.common.join(', ')}`);
    if (S.mode === 'video') startPeer(!!m.initiator);
    if (FINE_POINTER) $('#msgInput').focus();
  }

  function onPartnerLeft() {
    const msg = S.partner && S.partner.name ? withName('partnerLeftName') : t('partnerLeft');
    closePeer();
    S.pairId = null;
    sys(msg);
    if (S.mode === 'video') {
      setStatus('searching');
      findSoon(1200);
    } else {
      S.active = false;
      setStatus('idle');
    }
  }

  // ---------------------------------------------------------------- WebRTC
  async function startPeer(initiator) {
    const pairId = S.pairId;
    await loadIce();
    if (pairId !== S.pairId || !S.local) return;

    const pc = new RTCPeerConnection({ iceServers: S.iceServers });
    const peer = { pc, remoteSet: false, queue: [] };
    S.peer = peer;
    S.local.getTracks().forEach((tr) => pc.addTrack(tr, S.local));

    pc.ontrack = (e) => {
      const rv = $('#remoteVideo');
      const stream = e.streams[0] || new MediaStream([e.track]);
      if (rv.srcObject !== stream) {
        rv.srcObject = stream;
        rv.muted = false;
        rv.play().catch((err) => {
          if (!err || err.name !== 'NotAllowedError') return;
          // Browser blocked autoplay with sound: play muted, offer a button.
          rv.muted = true;
          rv.play().catch(() => {});
          $('#unmuteBtn').classList.remove('hidden');
        });
        Guard.watchRemote(rv, onRemoteFlag, (suspect) => {
          if (S.peer === peer) $('#remoteBox').classList.toggle('blurred', suspect);
        });
      }
    };
    pc.onicecandidate = (e) => {
      if (e.candidate && S.peer === peer) S.socket.emit('signal', { pairId, candidate: e.candidate.toJSON() });
    };
    const onState = () => {
      if (S.peer !== peer) return;
      const st = pc.connectionState || pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        clearTimeout(S.connectTimer);
        $('#remoteOverlay').classList.add('hidden');
      } else if (st === 'failed') {
        rtcFailed();
      }
    };
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
    clearTimeout(S.connectTimer);
    S.connectTimer = setTimeout(() => {
      if (S.peer === peer && pc.connectionState !== 'connected') rtcFailed();
    }, 20000);

    if (initiator) {
      try {
        const offer = await pc.createOffer();
        if (S.peer !== peer) return;
        await pc.setLocalDescription(offer);
        S.socket.emit('signal', { pairId, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      } catch (e) {
        console.warn('[rtc] offer failed', e);
        return rtcFailed();
      }
    }
    const early = S.early.splice(0);
    for (const m of early) await onSignal(m);
  }

  async function onSignal(m) {
    if (!m || m.pairId !== S.pairId) return;
    const peer = S.peer;
    if (!peer) {
      S.early.push(m);
      return;
    }
    const pc = peer.pc;
    try {
      if (m.sdp) {
        await pc.setRemoteDescription(m.sdp);
        if (S.peer !== peer) return;
        peer.remoteSet = true;
        for (const c of peer.queue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (m.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          if (S.peer !== peer) return;
          await pc.setLocalDescription(answer);
          S.socket.emit('signal', {
            pairId: m.pairId,
            sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
          });
        }
      } else if (m.candidate) {
        if (peer.remoteSet) await pc.addIceCandidate(m.candidate).catch(() => {});
        else peer.queue.push(m.candidate);
      }
    } catch (e) {
      console.warn('[rtc] signal error', e);
    }
  }

  function closePeer() {
    clearTimeout(S.connectTimer);
    Guard.stopRemote();
    if (S.peer) {
      const pc = S.peer.pc;
      S.peer = null;
      pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* already closed */
      }
    }
    S.early = [];
    const rv = $('#remoteVideo');
    rv.srcObject = null;
    $('#unmuteBtn').classList.add('hidden');
    $('#remoteBox').classList.remove('blurred');
    $('#partnerCountry').classList.add('hidden');
    $('#partnerBar').classList.add('hidden');
    S.partner = null;
    showTyping(false);
  }

  function rtcFailed() {
    if (!S.pairId) return;
    sys(t('rtcFailed'));
    find();
  }

  // ---------------------------------------------------------------- safety
  function onRemoteFlag() {
    if (S.status !== 'connected') return;
    $('#remoteBox').classList.add('blurred');
    report('nudity', 'ai');
  }

  function onSelfFlag() {
    const vt = S.local && S.local.getVideoTracks()[0];
    if (!vt) return;
    vt.enabled = false;
    $('#localBox').classList.add('blurred');
    toast(t('selfWarn'), 7000);
    clearTimeout(S.selfTimer);
    S.selfTimer = setTimeout(() => {
      vt.enabled = true;
      $('#localBox').classList.remove('blurred');
    }, 10000);
  }

  function report(reason, source) {
    if (!S.socket || !S.socket.connected) return;
    const wasConnected = S.status === 'connected';
    S.socket.emit('report', { reason, source }, (r) => {
      if (source !== 'user') return;
      if (r && r.ok) toast(t('reported'));
      else if (r && r.error === 'no_partner') toast(t('noPartner'));
    });
    if (wasConnected) {
      closePeer();
      S.pairId = null;
      const msg = source === 'ai' ? t('aiHidden') : t('reported');
      sys(msg);
      if (S.mode === 'text') {
        // Text chat only looks for someone new when you press Start.
        S.active = false;
        setStatus('idle');
      } else {
        setStatus('searching', msg);
        findSoon(1500);
      }
    }
  }

  function showBanned(b) {
    S.banned = true;
    S.active = false;
    closePeer();
    releaseLocal();
    const until = b && b.until ? new Date(b.until).toLocaleString(lang === 'ar' ? 'ar-MA' : lang) : null;
    $('#bannedUntil').textContent = until ? `${t('bannedUntil')} ${until}` : t('bannedForever');
    $$('.modal').forEach((m) => m.classList.add('hidden'));
    openModal('bannedModal');
    if (S.socket) S.socket.disconnect();
  }

  // ---------------------------------------------------------------- actions
  async function start(mode) {
    if (S.banned) return openModal('bannedModal');
    if (!$('#confirm18').checked) {
      toast(t('must18'));
      const box = $('#confirmBox');
      box.classList.remove('shake');
      void box.offsetWidth;
      box.classList.add('shake');
      return;
    }
    store.set('adult', true);
    S.mode = mode;
    if (location.pathname !== '/' + mode) history.pushState({ mode }, '', '/' + mode);
    showView('chat');
    $('#chat').classList.toggle('text-mode', mode === 'text');
    clearLog();
    setStatus('idle');
    if (mode === 'video') {
      loadIce();
      if (!(await ensureLocal())) return;
      Guard.prepare(); // download the safety model in the background
      find();
    } else {
      // Text chat waits for Start; you can already write your first message.
      releaseLocal();
      renderIntro();
      if (FINE_POINTER) $('#msgInput').focus();
    }
  }

  function next() {
    if (S.banned || !S.mode) return;
    if (S.mode === 'video' && !S.local) return start('video');
    find();
  }

  // The big button (and Esc): Start when idle, Stop while searching, Next
  // while chatting.
  function primaryAction() {
    if (S.banned || !S.mode) return;
    if (S.status === 'searching') return stop();
    next();
  }

  function stop() {
    const wasConnected = S.status === 'connected';
    clearTimeout(S.searchTimer);
    S.active = false;
    if (S.socket && S.socket.connected) S.socket.emit('leave');
    closePeer();
    S.pairId = null;
    setStatus('idle');
    if (wasConnected) sys(t('youLeft'));
    else if (S.searchLine) S.searchLine.remove();
    S.searchLine = null;
  }

  function exitChat() {
    if (S.mode) {
      clearTimeout(S.searchTimer);
      S.active = false;
      if (S.socket && S.socket.connected) S.socket.emit('leave');
      closePeer();
      S.pairId = null;
      releaseLocal();
      S.mode = null;
      S.status = 'idle';
    }
    showView('landing');
  }

  function sendTyping(on) {
    if (S.typingSent === on || !S.socket) return;
    S.typingSent = on;
    S.socket.emit('typing', on);
  }

  // ---------------------------------------------------------------- events
  $('#langSelect').addEventListener('change', (e) => {
    lang = DICT[e.target.value] ? e.target.value : 'en';
    store.set('lang', lang);
    applyLang();
    if (!S.mode && location.pathname !== homePath()) history.replaceState({}, '', homePath());
  });
  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.set('theme', next);
  });
  $('#brandLink').addEventListener('click', (e) => {
    e.preventDefault();
    if (location.pathname !== homePath()) history.pushState({}, '', homePath());
    exitChat();
  });
  window.addEventListener('popstate', () => {
    const m = location.pathname.match(/^\/(video|text)$/);
    if (m && $('#confirm18').checked) return start(m[1]);
    const pathLang = PATH_LANG[location.pathname] || (location.pathname === '/' ? 'en' : null);
    if (pathLang && pathLang !== lang) {
      lang = pathLang;
      store.set('lang', lang);
      applyLang();
    }
    exitChat();
  });

  $$('.mode-btn').forEach((b) => b.addEventListener('click', () => start(b.dataset.mode)));
  const interestInput = $('#interestInput');
  interestInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addInterest(interestInput.value);
      interestInput.value = '';
    } else if (e.key === 'Backspace' && !interestInput.value && prefs.interests.length) {
      prefs.interests.pop();
      savePrefs();
      renderChips();
    }
  });
  interestInput.addEventListener('blur', () => {
    addInterest(interestInput.value);
    interestInput.value = '';
  });
  $('#interestsBox').addEventListener('click', () => interestInput.focus());
  $$('#genderPills button').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.gender = b.dataset.gender;
      savePrefs();
      renderGender();
    })
  );
  $('#countrySelect').addEventListener('change', (e) => {
    prefs.country = e.target.value;
    savePrefs();
    renderMyFlag();
  });
  $('#nameInput').addEventListener('input', (e) => {
    prefs.name = e.target.value.replace(/\s+/g, ' ').trimStart().slice(0, 20);
    savePrefs();
  });
  $('#premiumBtn').addEventListener('click', () => toast(t('premiumAlert')));
  $('#confirm18').addEventListener('change', (e) => {
    store.set('adult', e.target.checked);
    $('#confirmBox').classList.remove('shake');
  });
  $('#rulesLink').addEventListener('click', (e) => {
    e.preventDefault();
    openModal('rulesModal');
  });
  $('#rulesOk').addEventListener('click', () => {
    store.set('rulesSeen', true);
    closeModal('rulesModal');
  });

  $('#nextBtn').addEventListener('click', primaryAction);
  $('#stopBtn').addEventListener('click', stop);
  $('#reportBtn').addEventListener('click', () => openModal('reportModal'));
  $('#reportFlagBtn').addEventListener('click', () => openModal('reportModal'));
  $('#textFlagBtn').addEventListener('click', () => openModal('reportModal'));
  $$('.reason-btn').forEach((b) =>
    b.addEventListener('click', () => {
      closeModal('reportModal');
      report(b.dataset.reason, 'user');
    })
  );
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('.modal').classList.add('hidden')));
  $$('.modal').forEach((m) =>
    m.addEventListener('click', (e) => {
      if (e.target === m && !m.hasAttribute('data-locked')) m.classList.add('hidden');
    })
  );
  $('#camRetry').addEventListener('click', () => {
    closeModal('camModal');
    start('video');
  });
  $('#camText').addEventListener('click', () => {
    closeModal('camModal');
    start('text');
  });
  $('#micBtn').addEventListener('click', () => {
    const a = S.local && S.local.getAudioTracks()[0];
    if (!a) return;
    a.enabled = !a.enabled;
    updateMic();
  });
  $('#unmuteBtn').addEventListener('click', () => {
    const rv = $('#remoteVideo');
    rv.muted = false;
    rv.play().catch(() => {});
    $('#unmuteBtn').classList.add('hidden');
  });

  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#msgInput');
    const text = input.value.trim();
    if (!text) return;
    if (S.status !== 'connected' || !S.socket) {
      // Keep the message in the box until someone is found.
      toast(S.status === 'searching' ? t('stillSearching') : t('pressStartFirst'));
      return;
    }
    input.value = '';
    clearTimeout(S.typingTimer);
    sendTyping(false);
    S.socket.emit('msg', text, (r) => {
      if (r && r.ok) addMsg('me', r.text);
      else if (r && r.error === 'slow_down') toast(t('slowDown'));
    });
  });
  // Enter sends, Shift+Enter starts a new line.
  $('#msgInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const form = $('#chatForm');
      if (form.requestSubmit) form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { cancelable: true }));
    }
  });
  $('#msgInput').addEventListener('input', () => {
    if (S.status !== 'connected') return;
    sendTyping(true);
    clearTimeout(S.typingTimer);
    S.typingTimer = setTimeout(() => sendTyping(false), 2500);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = openModals().filter((m) => !m.hasAttribute('data-locked'));
    if (open.length) {
      open.forEach((m) => m.classList.add('hidden'));
      return;
    }
    if (!$('#chat').classList.contains('hidden')) {
      e.preventDefault();
      primaryAction();
    }
  });

  // ---------------------------------------------------------------- boot
  applyLang();
  renderChips();
  renderGender();
  $('#nameInput').value = prefs.name;
  $('#confirm18').checked = store.get('adult', false) === true;

  async function pollStats() {
    if (!S.socket || !S.socket.connected) {
      try {
        const r = await fetch('/api/stats');
        setOnline((await r.json()).online);
      } catch {
        /* offline */
      }
    }
  }
  pollStats();
  setInterval(pollStats, 20000);

  const route = location.pathname.match(/^\/(video|text)$/);
  if (route && $('#confirm18').checked) {
    start(route[1]);
  } else {
    // Keep the address in step with the language shown (e.g. / -> /fr).
    if (location.pathname !== homePath()) history.replaceState({}, '', homePath());
    showView('landing');
    if (!store.get('rulesSeen', false)) openModal('rulesModal');
  }
})();
