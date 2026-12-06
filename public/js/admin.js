(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  let token = sessionStorage.getItem('sm_admin') || '';
  let timer = null;

  const fmt = (ms) => (ms ? new Date(ms).toLocaleString() : '—');
  const ago = (ms) => {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  };
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    for (const k of kids) e.append(k);
    return e;
  }

  async function api(path, body) {
    const res = await fetch('/api/admin' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 || res.status === 404 || res.status === 429) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.error || 'unauthorized'), { auth: true });
    }
    if (!res.ok) throw new Error('server error');
    return res.json();
  }

  function showLogin(msg) {
    clearInterval(timer);
    $('#loginBox').classList.remove('hidden');
    $('#adminBox').classList.add('hidden');
    $('#logout').classList.add('hidden');
    $('#loginErr').textContent = msg || '';
  }

  async function refresh() {
    let d;
    try {
      d = await api('/overview');
    } catch (e) {
      if (e.auth) {
        sessionStorage.removeItem('sm_admin');
        return showLogin(e.message === 'admin_disabled' ? 'Set ADMIN_TOKEN on the server first.' : e.message);
      }
      return;
    }
    $('#loginBox').classList.add('hidden');
    $('#adminBox').classList.remove('hidden');
    $('#logout').classList.remove('hidden');

    const stats = [
      ['Online', d.online],
      ['Chatting pairs', d.pairs],
      ['Waiting (video)', d.waiting.video],
      ['Waiting (text)', d.waiting.text],
      ['Distinct IPs', d.distinctIps],
      ['Active bans', d.bans.filter((b) => b.kind === 'device').length],
      ['Reports to ban', d.settings.reportsToBan],
      ['Storage', d.settings.storage],
    ];
    $('#stats').replaceChildren(...stats.map(([k, v]) => el('div', { className: 'stat' }, el('b', { textContent: v }), el('span', { textContent: k }))));
    $('#ipWarn').classList.toggle('hidden', !(d.online >= 6 && d.biggestIpShare > d.online * 0.8));

    const banned = new Set(d.bans.map((b) => b.key));
    $('#reports').replaceChildren(
      ...d.reports.map((r) => {
        const isBanned = banned.has(r.target);
        const actions = el('td');
        if (isBanned) actions.append(el('span', { className: 'tag', textContent: 'banned' }));
        else
          for (const [label, hours] of [['Ban 1d', 24], ['Ban 7d', 168], ['Forever', 0]]) {
            actions.append(
              el('button', {
                className: 'btn btn-outline mini',
                textContent: label,
                onclick: () => ban(r.target, r.targetIp, hours, r.reason),
              }),
              ' '
            );
          }
        return el(
          'tr',
          {},
          el('td', { textContent: ago(r.at), title: fmt(r.at) }),
          el('td', {}, el('span', { className: 'tag ' + r.reason, textContent: r.reason })),
          el('td', { textContent: r.source === 'ai' ? '🤖 AI' : '👤 user' }),
          el('td', { textContent: r.mode || '—' }),
          el('td', { textContent: r.durationSec != null ? r.durationSec + 's' : '—' }),
          el('td', {}, el('code', { textContent: r.target })),
          actions
        );
      })
    );

    $('#bans').replaceChildren(
      ...d.bans.map((b) =>
        el(
          'tr',
          {},
          el('td', {}, el('code', { textContent: b.key })),
          el('td', { textContent: b.kind }),
          el('td', { textContent: b.reason }),
          el('td', { textContent: b.by }),
          el('td', { textContent: fmt(b.at) }),
          el('td', { textContent: b.until ? fmt(b.until) : 'forever' }),
          el('td', {}, el('button', { className: 'btn btn-outline mini', textContent: 'Unban', onclick: () => unban(b.key) }))
        )
      )
    );
  }

  async function ban(device, ip, hours, reason) {
    if (!confirm(`Ban ${device} ${hours ? 'for ' + hours + ' h' : 'forever'}?`)) return;
    await api('/ban', { device, ip, hours, reason: 'manual: ' + reason }).catch((e) => alert(e.message));
    refresh();
  }
  async function unban(key) {
    if (!confirm('Unban ' + key + '?')) return;
    await api('/unban', { key }).catch((e) => alert(e.message));
    refresh();
  }

  function startPolling() {
    refresh();
    clearInterval(timer);
    timer = setInterval(refresh, 10000);
  }

  $('#loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    token = $('#token').value.trim();
    sessionStorage.setItem('sm_admin', token);
    startPolling();
  });
  $('#logout').addEventListener('click', () => {
    token = '';
    sessionStorage.removeItem('sm_admin');
    showLogin();
  });

  if (token) startPolling();
  else showLogin();
})();
