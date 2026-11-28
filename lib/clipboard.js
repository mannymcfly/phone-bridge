const { spawn } = require('child_process');

const inElectron = Boolean(process.versions.electron);

// Copies text to the Windows clipboard.
// Inside the desktop app this uses Electron's clipboard. Standalone, it shells out to
// PowerShell with the text base64-encoded over stdin, so it never touches a command line.
function copyToClipboard(text) {
  if (inElectron) {
    require('electron').clipboard.writeText(text);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const script =
      '$b = [Console]::In.ReadToEnd().Trim(); ' +
      'Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)))';
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    });
    ps.on('error', () => resolve(false));
    ps.on('close', (code) => resolve(code === 0));
    ps.stdin.end(Buffer.from(text, 'utf8').toString('base64'));
  });
}

module.exports = { copyToClipboard };
