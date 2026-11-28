// Phone Bridge desktop app: runs the share server and shows it in its own window,
// with a taskbar button and a system-tray icon. Closing the window keeps it running in the tray.
const { app, BrowserWindow, Tray, Menu, shell, nativeTheme, nativeImage, Notification, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const APP_ID = 'com.phonebridge.app';
const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(__dirname, 'assets');
const WINDOW_ICON = path.join(ASSETS, 'icon.ico');
const TRAY_ICON = path.join(ASSETS, 'tray.png'); // tray@2x.png is picked up automatically

app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Data lives with the user's app data so updates to the app never touch it.
  process.env.PB_DATA_DIR = path.join(app.getPath('userData'), 'data');
  main();
}

function main() {
  const STATE_FILE = path.join(app.getPath('userData'), 'app-state.json');
  const readState = () => {
    try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
  };
  const state = readState();
  const saveState = () => {
    try { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); } catch {}
  };

  let win = null;
  let tray = null;
  let quitting = false;
  let baseUrl = '';
  let server;

  // ---------- window ----------
  function createWindow(show) {
    const b = state.bounds || {};
    win = new BrowserWindow({
      width: b.width || 560,
      height: b.height || 820,
      x: b.x,
      y: b.y,
      minWidth: 360,
      minHeight: 480,
      show: false,
      title: 'Phone Bridge',
      icon: WINDOW_ICON,
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.setMenu(null);
    win.loadURL(baseUrl);
    win.once('ready-to-show', () => show && win.show());

    win.on('close', (e) => {
      state.bounds = win.getNormalBounds();
      saveState();
      if (quitting) return;
      e.preventDefault();
      win.hide();
      if (!state.trayHintShown) {
        state.trayHintShown = true;
        saveState();
        if (Notification.isSupported()) {
          new Notification({
            title: 'Phone Bridge is still running',
            body: 'It keeps receiving from your iPhone. Click the icon in the system tray (by the clock) to reopen it.',
          }).show();
        }
      }
    });

    // Links that would open a new window: web links go to the default browser,
    // shared files open in their default Windows app (Photos, PDF viewer…).
    win.webContents.setWindowOpenHandler(({ url }) => {
      openUrl(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      let sameApp = false;
      try { sameApp = new URL(url).origin === baseUrl; } catch {}
      if (!sameApp) {
        e.preventDefault();
        openUrl(url);
      }
    });
  }

  function showWindow() {
    if (!win || win.isDestroyed()) createWindow(true);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function safeName(name) {
    return (name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150);
  }

  // File types that open in a viewer rather than running anything. Everything else is
  // only revealed in File Explorer, never launched, so a shared ".bat" or ".exe" can't run with a click.
  const OPENABLE = new Set([
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif',
    '.pdf', '.txt', '.mp4', '.mov', '.m4v', '.mp3', '.m4a', '.wav',
  ]);

  // Tag a file as "downloaded from another computer" (Mark of the Web), so Windows
  // SmartScreen and Office Protected View treat it with suspicion.
  function markOfTheWeb(file) {
    try {
      fs.writeFileSync(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=' + baseUrl + '\r\n');
    } catch {}
  }

  function openUrl(url) {
    let u;
    try { u = new URL(url); } catch { return; }
    if (url.startsWith(baseUrl + '/files/')) {
      const id = decodeURIComponent(u.pathname.split('/')[2] || '');
      const item = server.store.get(id);
      if (!item) return;
      // Copy to a temp folder under its real name so the viewer shows e.g. "Receipt.pdf".
      const dir = path.join(os.tmpdir(), 'PhoneBridge', path.basename(id));
      const dest = path.join(dir, safeName(item.name));
      try {
        fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(server.store.filePath(item), dest);
          markOfTheWeb(dest);
        }
        if (OPENABLE.has(path.extname(dest).toLowerCase())) shell.openPath(dest);
        else shell.showItemInFolder(dest);
      } catch (err) {
        dialog.showErrorBox('Phone Bridge', 'Could not open the file: ' + err.message);
      }
      return;
    }
    if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
  }

  // Downloads go straight to the Downloads folder.
  function setupDownloads() {
    session.defaultSession.on('will-download', (e, item) => {
      const downloads = app.getPath('downloads');
      const parsed = path.parse(safeName(item.getFilename()));
      let dest = path.join(downloads, parsed.base);
      for (let n = 1; fs.existsSync(dest); n++) dest = path.join(downloads, `${parsed.name} (${n})${parsed.ext}`);
      item.setSavePath(dest);
      item.once('done', (ev, result) => {
        if (result !== 'completed') return;
        markOfTheWeb(dest);
        if (!Notification.isSupported()) return;
        const n = new Notification({ title: 'Saved to Downloads', body: path.basename(dest) });
        n.on('click', () => shell.showItemInFolder(dest));
        n.show();
      });
    });
  }

  // ---------- tray ----------
  function loginEnabled() {
    return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
  }

  function setLogin(enabled) {
    app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
  }

  function buildTrayMenu() {
    return Menu.buildFromTemplate([
      { label: 'Open Phone Bridge', click: showWindow },
      { type: 'separator' },
      {
        label: 'Start when I log in',
        type: 'checkbox',
        checked: loginEnabled(),
        click: (mi) => {
          setLogin(mi.checked);
          tray.setContextMenu(buildTrayMenu());
        },
      },
      { label: 'Open shared files folder', click: () => shell.openPath(server.store.FILES_DIR) },
      { type: 'separator' },
      {
        label: 'Quit Phone Bridge',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]);
  }

  function createTray() {
    tray = new Tray(nativeImage.createFromPath(TRAY_ICON));
    tray.setToolTip('Phone Bridge');
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', showWindow);
  }

  // Start Menu shortcut carrying our AppUserModelID: lets Windows show proper
  // toast notifications and lets you pin the app to the taskbar / Start.
  function ensureStartMenuShortcut() {
    if (!app.isPackaged) return;
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Phone Bridge.lnk');
    shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
      target: process.execPath,
      appUserModelId: APP_ID,
      icon: process.execPath,
      iconIndex: 0,
      description: 'Share text, links, photos and PDFs between your iPhone and this PC',
    });
  }

  // ---------- lifecycle ----------
  app.on('second-instance', showWindow);
  app.on('before-quit', () => (quitting = true));
  app.on('window-all-closed', () => {}); // keep running in the tray

  app.whenReady().then(async () => {
    server = require(path.join(ROOT, 'server.js'));
    try {
      await server.start();
    } catch (err) {
      dialog.showErrorBox(
        'Phone Bridge',
        err.code === 'EADDRINUSE'
          ? `Port ${server.PORT} is already in use. Another copy of Phone Bridge (or the old background version) may be running. Close it and try again.`
          : 'Could not start: ' + err.message
      );
      quitting = true;
      app.quit();
      return;
    }
    baseUrl = `http://localhost:${server.PORT}`;
    require(path.join(ROOT, 'lib', 'notify.js')).setClickHandler(showWindow);

    if (app.isPackaged && !state.loginConfigured) {
      setLogin(true); // on by default; toggle from the tray menu
      state.loginConfigured = true;
      saveState();
    }
    ensureStartMenuShortcut();
    setupDownloads();
    // The page never needs camera, mic, location, etc. Refuse them all.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
    createTray();
    createWindow(!process.argv.includes('--hidden'));
  });
}
