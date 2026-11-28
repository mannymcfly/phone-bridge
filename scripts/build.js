// Builds the Phone Bridge desktop app and installs it for the current user.
//   npm run build            -> package + install to %LOCALAPPDATA%\Programs\Phone Bridge, then launch
//   npm run build -- --no-install   -> package only (output in dist/)
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');
const { renderIcon, renderIco } = require('../lib/icon');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'electron', 'assets');
const APP_NAME = 'Phone Bridge';
const INSTALL_DIR = path.join(process.env.LOCALAPPDATA, 'Programs', APP_NAME);
const USER_DATA = path.join(process.env.APPDATA, APP_NAME, 'data');
const doInstall = !process.argv.includes('--no-install');

async function main() {
  console.log('• Drawing icons…');
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.writeFileSync(path.join(ASSETS, 'icon.ico'), renderIco());
  fs.writeFileSync(path.join(ASSETS, 'tray.png'), renderIcon(16));
  fs.writeFileSync(path.join(ASSETS, 'tray@2x.png'), renderIcon(32));
  fs.writeFileSync(path.join(ROOT, 'public', 'icon.png'), renderIcon(180));

  console.log('• Packaging…');
  const mod = require('@electron/packager');
  const packager = mod.packager || mod.default || mod;
  const [outDir] = await packager({
    dir: ROOT,
    out: path.join(ROOT, 'dist'),
    name: APP_NAME,
    executableName: APP_NAME,
    platform: 'win32',
    arch: 'x64',
    icon: path.join(ASSETS, 'icon.ico'),
    asar: false,
    overwrite: true,
    prune: true,
    ignore: [/^\/dist($|\/)/, /^\/data($|\/)/, /^\/\.claude($|\/)/, /^\/scripts($|\/)/, /\.(bat|vbs)$/],
    win32metadata: {
      CompanyName: APP_NAME,
      ProductName: APP_NAME,
      FileDescription: APP_NAME,
      OriginalFilename: `${APP_NAME}.exe`,
    },
  });
  console.log('  built', outDir);
  if (!doInstall) return;

  console.log('• Installing to', INSTALL_DIR);
  try { execSync(`taskkill /IM "${APP_NAME}.exe" /F`, { stdio: 'ignore' }); } catch {}
  await new Promise((r) => setTimeout(r, 1000));
  fs.rmSync(INSTALL_DIR, { recursive: true, force: true });
  fs.cpSync(outDir, INSTALL_DIR, { recursive: true });

  const oldData = path.join(ROOT, 'data');
  if (!fs.existsSync(USER_DATA) && fs.existsSync(oldData)) {
    console.log('• Moving your shared items and pairing key into', USER_DATA);
    fs.cpSync(oldData, USER_DATA, { recursive: true });
  }

  console.log('• Launching…');
  spawn(path.join(INSTALL_DIR, `${APP_NAME}.exe`), [], { detached: true, stdio: 'ignore' }).unref();
  console.log(`\nDone. Phone Bridge is installed and running.\nFind it in the Start menu, or right-click its taskbar button → "Pin to taskbar".`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
