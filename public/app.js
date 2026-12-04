(() => {
  const $ = (id) => document.getElementById(id);
  const feed = $('feed');
  const items = new Map();
  let info = null;

  // ---------- utils ----------
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (t.hidden = true), 1800);
  }

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function formatSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function formatTime(iso) {
    const d = new Date(iso);
    const diff = (Date.now() - d) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + ' min ago';
    if (d.toDateString() === new Date().toDateString())
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // Clipboard API needs HTTPS or localhost; the phone uses plain http over Wi-Fi,
  // so fall back to the old select-and-copy trick (works in iOS Safari).
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return toast('Copied');
      }
    } catch {}
    const ta = el('textarea', { value: text, readOnly: true });
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
    document.body.append(ta);
    ta.focus();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? 'Copied' : 'Copy failed — long-press to copy');
  }

  async function api(method, url, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res.json();
  }

  // ---------- rendering ----------
  // Image types the server will display (others, like SVG, are download-only).
  const PREVIEW_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']);

  function fileIcon(item) {
    if (item.mime === 'application/pdf') return '📄';
    if (item.mime && item.mime.startsWith('video/')) return '🎬';
    if (item.mime && item.mime.startsWith('text/')) return '📝';
    return '📦';
  }

  function render(item, flash) {
    const li = el('li', { className: 'card item' + (flash ? ' flash' : '') });
    li.dataset.id = item.id;

    const from = item.from === 'phone' ? 'From iPhone' : 'From PC';
    li.append(
      el('div', { className: 'meta' },
        el('span', { className: 'badge ' + item.from, textContent: from }),
        el('span', { textContent: '·' }),
        el('time', { textContent: formatTime(item.time), dateTime: item.time }))
    );

    const body = el('div', { className: 'body' });
    const actions = el('div', { className: 'actions' });
    const btn = (label, onClick, cls = 'secondary') =>
      el('button', { className: 'btn small ' + cls, textContent: label, onclick: onClick });
    const linkBtn = (label, href, extra = {}) =>
      el('a', { className: 'btn small secondary', textContent: label, href, ...extra });

    if (item.type === 'text') {
      body.append(el('pre', { textContent: item.text }));
      actions.append(btn('Copy', () => copyText(item.text)));
    } else if (item.type === 'link') {
      body.append(el('a', { className: 'url', href: item.text, textContent: item.text, target: '_blank', rel: 'noopener' }));
      actions.append(
        linkBtn('Open', item.text, { target: '_blank', rel: 'noopener' }),
        btn('Copy', () => copyText(item.text))
      );
    } else {
      const url = '/files/' + encodeURIComponent(item.id);
      const preview = PREVIEW_TYPES.has(item.mime);
      if (preview) {
        body.append(el('a', { href: url, target: '_blank' }, el('img', { src: url, alt: item.name, loading: 'lazy' })));
      }
      body.append(
        el('div', { className: 'fileline' },
          preview ? null : el('span', { className: 'ficon', textContent: fileIcon(item) }),
          el('div', {},
            el('div', { className: 'fname', textContent: item.name }),
            el('div', { className: 'muted', textContent: formatSize(item.size) })))
      );
      actions.append(
        linkBtn('Open', url, { target: '_blank' }),
        linkBtn('Download', url + '?download=1', { download: item.name })
      );
    }
    actions.append(el('span', { className: 'spacer' }), btn('Delete', () => removeItem(item.id), 'danger'));
    li.append(body, actions);
    return li;
  }

  function refreshEmpty() {
    $('empty').hidden = items.size > 0;
    $('clearAll').hidden = items.size === 0;
  }

  function addItem(item, flash) {
    if (items.has(item.id)) return;
    items.set(item.id, item);
    const node = render(item, flash);
    // keep newest first
    const next = [...feed.children].find((c) => items.get(c.dataset.id)?.time < item.time);
    feed.insertBefore(node, next || null);
    refreshEmpty();
  }

  function dropItem(id) {
    items.delete(id);
    feed.querySelector(`[data-id="${CSS.escape(id)}"]`)?.remove();
    refreshEmpty();
  }

  async function removeItem(id) {
    try {
      await api('DELETE', '/api/items/' + encodeURIComponent(id));
      dropItem(id);
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- sending ----------
  async function sendText() {
    const text = $('text').value.trim();
    if (!text) return $('text').focus();
    $('send').disabled = true;
    try {
      addItem(await api('POST', '/api/text', { text }), true);
      $('text').value = '';
      toast('Sent');
    } catch (e) {
      toast('Send failed: ' + e.message);
    } finally {
      $('send').disabled = false;
    }
  }

  function uploadFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    const fd = new FormData();
    for (const f of files) fd.append('file', f, f.name || 'pasted.png');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) $('progress').textContent = `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      $('progress').textContent = '';
      if (xhr.status >= 200 && xhr.status < 300) {
        for (const item of JSON.parse(xhr.responseText)) addItem(item, true);
        toast(files.length > 1 ? `Sent ${files.length} files` : 'Sent');
      } else {
        let msg = xhr.statusText;
        try { msg = JSON.parse(xhr.responseText).error; } catch {}
        toast('Upload failed: ' + msg);
      }
    };
    xhr.onerror = () => {
      $('progress').textContent = '';
      toast('Upload failed — is the PC still on?');
    };
    $('progress').textContent = 'Uploading…';
    xhr.send(fd);
  }

  // ---------- phone presence (PC only) ----------
  // The QR/pairing panel shows only until a phone has paired, unless opened by hand.
  let presenceState = { connected: false, lastSeen: null };
  let pairOverride = null; // null = automatic, true = shown by user, false = hidden by user

  function renderPresence() {
    const p = presenceState;
    const paired = Boolean(p.lastSeen);
    const showPair = pairOverride ?? !paired;
    $('pair').hidden = !showPair;
    $('showPair').hidden = showPair;
    $('phoneDot').classList.toggle('on', p.connected);
    $('phoneStatus').textContent = p.connected
      ? 'iPhone connected'
      : paired
        ? `iPhone paired · last seen ${formatTime(p.lastSeen)}`
        : 'No phone paired yet';
  }

  function onPresence(p) {
    const justConnected = p.connected && !presenceState.connected;
    const firstPair = p.lastSeen && !presenceState.lastSeen;
    presenceState = p;
    if (justConnected || firstPair) pairOverride = null; // phone showed up: tuck the QR away
    renderPresence();
  }

  // ---------- live updates ----------
  function connect() {
    const es = new EventSource('/api/events');
    es.onopen = () => {
      $('status').textContent = 'connected';
      $('status').classList.add('live');
      loadItems(); // catch up on anything missed while disconnected
    };
    es.onerror = () => {
      $('status').textContent = 'reconnecting…';
      $('status').classList.remove('live');
    };
    es.addEventListener('add', (e) => addItem(JSON.parse(e.data), true));
    es.addEventListener('remove', (e) => dropItem(JSON.parse(e.data).id));
    if (info.local) es.addEventListener('presence', (e) => onPresence(JSON.parse(e.data)));
    es.addEventListener('clear', () => {
      items.clear();
      feed.replaceChildren();
      refreshEmpty();
    });
  }

  async function loadItems() {
    const list = await api('GET', '/api/items');
    const ids = new Set(list.map((i) => i.id));
    for (const id of [...items.keys()]) if (!ids.has(id)) dropItem(id);
    for (const item of list) addItem(item, false);
    refreshEmpty();
  }

  // The PC's Wi-Fi address can change (new network, router reboot) while this page
  // stays open for days. Re-check it so the QR code never points at a stale address.
  async function refreshAddress() {
    try {
      const fresh = await api('GET', '/api/info');
      if (!fresh.local || fresh.baseUrl === info.baseUrl) return;
      info.baseUrl = fresh.baseUrl;
      info.qr = fresh.qr;
      info.pairUrl = fresh.pairUrl;
      $('qr').src = fresh.qr;
      $('baseUrl').textContent = fresh.baseUrl;
    } catch {}
  }

  // ---------- setup ----------
  async function init() {
    info = await api('GET', '/api/info').catch(() => ({ authed: false }));
    if (!info.authed) {
      $('unpaired').hidden = false;
      $('status').textContent = 'not paired';
      return;
    }
    $('composer').hidden = false;
    $('feedHead').hidden = false;
    document.querySelectorAll('.pc-only').forEach((n) => (n.hidden = !info.local));

    if (info.local) {
      $('qr').src = info.qr;
      $('baseUrl').textContent = info.baseUrl;
      $('optClipboard').checked = info.settings.copyToClipboard;
      $('optNotify').checked = info.settings.notifications;
      presenceState = info.presence || { connected: false, lastSeen: null };
      $('phoneBar').hidden = false;
      $('hidePair').onclick = () => {
        pairOverride = false;
        renderPresence();
      };
      $('showPair').onclick = () => {
        pairOverride = true;
        renderPresence();
      };
      renderPresence();
      const saveSettings = () =>
        api('POST', '/api/settings', {
          copyToClipboard: $('optClipboard').checked,
          notifications: $('optNotify').checked,
        }).then(() => toast('Saved'));
      $('optClipboard').onchange = saveSettings;
      $('optNotify').onchange = saveSettings;
      document.title = 'Phone Bridge';
    }

    $('send').onclick = sendText;
    $('text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendText();
    });
    $('files').onchange = (e) => {
      uploadFiles(e.target.files);
      e.target.value = '';
    };
    $('clearAll').onclick = async () => {
      if (!confirm('Delete everything shared? This removes the files from the PC too.')) return;
      await api('DELETE', '/api/items');
    };

    // paste images/files anywhere
    document.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) {
        e.preventDefault();
        uploadFiles(files);
      }
    });

    // drag & drop
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; $('drop').hidden = false; } });
    window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      $('drop').hidden = true;
      uploadFiles(e.dataTransfer.files);
    });

    await loadItems();
    connect();
    setInterval(() => {
      document.querySelectorAll('.item time').forEach((t) => (t.textContent = formatTime(t.dateTime)));
      if (info.local) {
        renderPresence();
        refreshAddress();
      }
    }, 30000);
    if (info.local) {
      window.addEventListener('focus', refreshAddress);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refreshAddress();
      });
    }
  }

  init();
})();
