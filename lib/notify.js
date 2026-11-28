const path = require('path');
const { spawn } = require('child_process');

const ICON = path.join(__dirname, '..', 'public', 'icon.png');
const inElectron = Boolean(process.versions.electron);

// What happens when a notification is clicked. The desktop app replaces this
// with "show the window"; standalone it opens the inbox in the browser.
let onClick = () => {
  spawn('cmd.exe', ['/c', 'start', '', 'http://localhost:8787'], { windowsHide: true, detached: true }).unref();
};

let notifier = null;
if (!inElectron) {
  notifier = require('node-notifier');
  notifier.on('click', () => onClick());
}

function setClickHandler(fn) {
  onClick = fn;
}

function setInboxUrl(url) {
  if (inElectron) return;
  onClick = () => spawn('cmd.exe', ['/c', 'start', '', url], { windowsHide: true, detached: true }).unref();
}

function notify(title, message, click) {
  const body = message.length > 200 ? message.slice(0, 197) + '…' : message;
  try {
    if (inElectron) {
      const { Notification } = require('electron');
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body, icon: ICON });
      n.on('click', () => (click || onClick)());
      n.show();
    } else {
      notifier.notify({ title, message: body, icon: ICON, appID: 'Phone Bridge', wait: true });
    }
  } catch (err) {
    console.warn('Notification failed:', err.message);
  }
}

module.exports = { notify, setClickHandler, setInboxUrl };
