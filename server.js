const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');

const store = require('./lib/store');
const { copyToClipboard } = require('./lib/clipboard');
const { notify, setInboxUrl } = require('./lib/notify');
const { ensureIcon } = require('./lib/icon');

const { config } = store;
const PORT = Number(process.env.PORT) || config.port || 8787;
const PUBLIC_DIR = path.join(__dirname, 'public');
ensureIcon(path.join(PUBLIC_DIR, 'icon.png'));

const app = express();
app.disable('x-powered-by');

// ---------- helpers ----------
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function tokenMatches(t) {
  if (typeof t !== 'string' || t.length !== config.token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(t), Buffer.from(config.token));
}

function isAuthed(req) {
  return (
    isLocal(req) ||
    tokenMatches(req.get('x-token')) ||
    tokenMatches(req.query.t) ||
    tokenMatches(cookies(req).pb_token)
  );
}

function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: 'Not paired. Scan the QR code shown on your PC.' });
}

function lanAddresses() {
  const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Bluetooth|Tailscale|ZeroTier/i;
  const found = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      let score = 0;
      if (virtual.test(name)) score -= 10;
      if (/wi-?fi|wlan|wireless/i.test(name)) score += 3;
      if (a.address.startsWith('192.168.')) score += 2;
      else if (a.address.startsWith('10.')) score += 1;
      found.push({ name, address: a.address, score });
    }
  }
  return found.sort((x, y) => y.score - x.score);
}

function origin(req) {
  return isLocal(req) ? 'pc' : 'phone';
}

// ---------- request hardening ----------
// The hostnames this server may legitimately be reached by: this PC, plus its LAN addresses.
// Anything else (e.g. "attacker.example" resolving to 127.0.0.1) is a DNS-rebinding attempt.
let hostCache = { at: 0, set: new Set() };
function allowedHosts() {
  if (Date.now() - hostCache.at < 30000) return hostCache.set;
  const set = new Set(['localhost', '127.0.0.1', '[::1]']);
  for (const a of lanAddresses()) set.add(a.address);
  const h = os.hostname().toLowerCase();
  set.add(h);
  set.add(h + '.local');
  hostCache = { at: Date.now(), set };
  return set;
}

function hostAllowed(hostHeader) {
  if (!hostHeader) return false;
  try {
    const u = new URL('http://' + hostHeader);
    const port = Number(u.port || 80);
    return port === PORT && allowedHosts().has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Fix 1: refuse requests addressed to any other hostname.
app.use((req, res, next) => {
  if (hostAllowed(req.headers.host)) return next();
  res.status(421).type('text').send('Unknown host');
});

// Fix 2: refuse state-changing requests made by other websites (CSRF).
// Browsers always label cross-site requests with Origin / Sec-Fetch-Site; the iPhone
// Shortcuts and other non-browser clients send neither, so they still work.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use((req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  const originHeader = req.headers.origin;
  if (originHeader !== undefined) {
    let ok = false;
    try {
      const u = new URL(originHeader);
      ok = u.protocol === 'http:' && hostAllowed(u.host);
    } catch {}
    if (!ok) return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  next();
});

const MIME_BY_EXT = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif',
  '.txt': 'text/plain', '.mov': 'video/quicktime', '.mp4': 'video/mp4',
};

function fixName(name) {
  if (!name) return 'file';
  if (/[^\x00-\xff]/.test(name)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

function formatSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

// ---------- live updates (Server-Sent Events) ----------
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 25000).unref();

// ---------- phone presence ----------
// "connected" = the phone has the Phone Bridge page open right now (live event stream).
// lastSeen = the last time any paired phone request arrived (page, Shortcut, upload…).
let phoneStreams = 0;
let lastPresenceBroadcast = 0;
let lastPresenceSave = 0;

function presence() {
  return { connected: phoneStreams > 0, lastSeen: config.phoneLastSeen || null };
}

function broadcastPresence() {
  lastPresenceBroadcast = Date.now();
  broadcast('presence', presence());
}

function touchPhone() {
  const firstTime = !config.phoneLastSeen;
  config.phoneLastSeen = new Date().toISOString();
  const now = Date.now();
  if (firstTime || now - lastPresenceSave > 60000) {
    lastPresenceSave = now;
    store.saveConfig();
  }
  if (firstTime || now - lastPresenceBroadcast > 30000) broadcastPresence();
}

app.use((req, res, next) => {
  if (!isLocal(req) && isAuthed(req)) touchPhone();
  next();
});

async function onNewItem(item) {
  broadcast('add', item);
  if (item.from !== 'phone') return;
  if ((item.type === 'text' || item.type === 'link') && config.copyToClipboard) {
    await copyToClipboard(item.text);
  }
  if (config.notifications) {
    if (item.type === 'text') notify('Text from iPhone' + (config.copyToClipboard ? ' (copied)' : ''), item.text);
    else if (item.type === 'link') notify('Link from iPhone' + (config.copyToClipboard ? ' (copied)' : ''), item.text);
    else notify('File from iPhone', `${item.name} (${formatSize(item.size)})`);
  }
}

// ---------- routes ----------
app.get('/pair', (req, res) => {
  if (!tokenMatches(req.query.t)) {
    return res.status(401).send('Invalid pairing link. Scan the QR code on your PC again.');
  }
  res.setHeader(
    'Set-Cookie',
    `pb_token=${config.token}; Path=/; Max-Age=${60 * 60 * 24 * 3650}; SameSite=Lax; HttpOnly`
  );
  res.redirect('/');
});

app.get('/api/info', async (req, res) => {
  const authed = isAuthed(req);
  const info = { authed, local: isLocal(req) };
  if (authed) {
    const addrs = lanAddresses();
    const base = addrs.length ? `http://${addrs[0].address}:${PORT}` : `http://localhost:${PORT}`;
    Object.assign(info, {
      token: config.token,
      baseUrl: base,
      addresses: addrs.map((a) => ({ name: a.name, url: `http://${a.address}:${PORT}` })),
      pairUrl: `${base}/pair?t=${config.token}`,
      settings: { copyToClipboard: config.copyToClipboard, notifications: config.notifications },
    });
    if (info.local) {
      info.qr = await QRCode.toDataURL(info.pairUrl, { margin: 1, width: 240 });
      info.presence = presence();
    }
  }
  res.json(info);
});

app.use('/api', requireAuth);
app.use('/files', requireAuth);

app.post('/api/settings', express.json(), (req, res) => {
  if (!isLocal(req)) return res.status(403).json({ error: 'Settings can only be changed on the PC.' });
  for (const k of ['copyToClipboard', 'notifications']) {
    if (typeof req.body[k] === 'boolean') config[k] = req.body[k];
  }
  store.saveConfig();
  res.json({ copyToClipboard: config.copyToClipboard, notifications: config.notifications });
});

app.get('/api/items', (req, res) => res.json(store.list()));

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(': connected\n\n');
  clients.add(res);
  const fromPhone = !isLocal(req);
  if (fromPhone) {
    phoneStreams++;
    broadcastPresence();
  }
  req.on('close', () => {
    clients.delete(res);
    if (fromPhone) {
      phoneStreams--;
      broadcastPresence();
    }
  });
});

app.post(
  '/api/text',
  express.json({ limit: '2mb' }),
  express.urlencoded({ extended: false, limit: '2mb' }),
  express.text({ type: 'text/*', limit: '2mb' }),
  async (req, res) => {
    let text = typeof req.body === 'string' ? req.body : req.body && req.body.text;
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'No text' });
    text = text.trim();
    const type = /^https?:\/\/\S+$/i.test(text) ? 'link' : 'text';
    const item = store.add({ type, text, from: origin(req) });
    res.json(item);
    onNewItem(item);
  }
);

const upload = multer({
  storage: multer.diskStorage({
    destination: store.FILES_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(fixName(file.originalname)).toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, store.newId() + ext);
    },
  }),
  limits: { fileSize: (config.maxUploadMB || 200) * 1024 * 1024 },
});

async function convertHeicIfNeeded(file, name, mime) {
  if (!/image\/hei[cf]/.test(mime)) return { name, mime, stored: file.filename, size: file.size };
  try {
    const heicConvert = require('heic-convert');
    const input = await fs.promises.readFile(file.path);
    const output = Buffer.from(await heicConvert({ buffer: input, format: 'JPEG', quality: 0.9 }));
    const stored = path.parse(file.filename).name + '.jpg';
    await fs.promises.writeFile(path.join(store.FILES_DIR, stored), output);
    await fs.promises.rm(file.path, { force: true });
    return { name: name.replace(/\.hei[cf]$/i, '') + '.jpg', mime: 'image/jpeg', stored, size: output.length };
  } catch (err) {
    console.warn('HEIC conversion failed, keeping original:', err.message);
    return { name, mime, stored: file.filename, size: file.size };
  }
}

app.post('/api/upload', upload.any(), async (req, res) => {
  const files = req.files || [];
  const added = [];
  for (const f of files) {
    const name = fixName(f.originalname);
    const ext = path.extname(name).toLowerCase();
    let mime = f.mimetype;
    if (!mime || mime === 'application/octet-stream') mime = MIME_BY_EXT[ext] || 'application/octet-stream';
    const conv = await convertHeicIfNeeded(f, name, mime);
    added.push(
      store.add({ id: path.parse(conv.stored).name, type: 'file', from: origin(req), ...conv })
    );
  }
  const text = req.body && typeof req.body.text === 'string' ? req.body.text.trim() : '';
  if (text) {
    added.push(store.add({ type: /^https?:\/\/\S+$/i.test(text) ? 'link' : 'text', text, from: origin(req) }));
  }
  if (!added.length) return res.status(400).json({ error: 'No files received' });
  res.json(added);
  for (const item of added.reverse()) await onNewItem(item);
});

// Fix 4: only types that can't run code are shown in the browser; everything else
// (HTML, SVG, scripts, unknown types…) is always a download.
const INLINE_SAFE = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp',
  'application/pdf', 'text/plain',
  'video/mp4', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav',
]);

app.get('/files/:id', (req, res) => {
  const item = store.get(req.params.id);
  if (!item || item.type !== 'file') return res.status(404).send('Not found');
  const mime = (item.mime || '').toLowerCase().split(';')[0].trim();
  const inline = INLINE_SAFE.has(mime) && !req.query.download;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (mime !== 'application/pdf') {
    // Treat the file as an isolated, script-less document even if a browser does render it.
    // (Not applied to PDFs: it would stop the browser's built-in PDF viewer.)
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  }
  if (inline) {
    res.type(mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(item.name)}`);
  } else {
    res.attachment(item.name); // (sets a type from the extension, so override it after)
    res.type('application/octet-stream');
  }
  res.sendFile(store.filePath(item));
});

app.delete('/api/items/:id', (req, res) => {
  if (!store.remove(req.params.id)) return res.status(404).json({ error: 'Not found' });
  broadcast('remove', { id: req.params.id });
  res.json({ ok: true });
});

app.delete('/api/items', (req, res) => {
  store.clear();
  broadcast('clear', {});
  res.json({ ok: true });
});

app.use(express.static(PUBLIC_DIR));

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

// Starts listening. Resolves once ready; rejects with err.code 'EADDRINUSE' if the port is taken.
function start() {
  return new Promise((resolve, reject) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      const addrs = lanAddresses();
      console.log(`[${new Date().toLocaleString()}]`);
      setInboxUrl(`http://localhost:${PORT}`);
      console.log(`\nPhone Bridge is running.`);
      console.log(`  On this PC:   http://localhost:${PORT}`);
      for (const a of addrs) console.log(`  On Wi-Fi:     http://${a.address}:${PORT}   (${a.name})`);
      console.log(`\nOpen http://localhost:${PORT} and scan the QR code with your iPhone camera to pair.\n`);
      resolve(server);
    });
    server.on('error', reject);
  });
}

module.exports = { start, PORT, store };

if (require.main === module) {
  start().catch((err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Phone Bridge is already running on port ${PORT} — open http://localhost:${PORT}`);
      process.exit(0);
    }
    throw err;
  });
}
