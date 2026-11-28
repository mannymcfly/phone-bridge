# Phone Bridge

Share text, links, PDFs and images between your iPhone and your Windows PC over your Wi-Fi. There's nothing to install on the phone and no account to create. Everything stays on your network.

## The desktop app

Phone Bridge is a Windows app with its own window, a taskbar button and a system-tray icon.

- **Install or update:** run `npm install` once, then `npm run build`. This packages the app and installs it to `%LOCALAPPDATA%\Programs\Phone Bridge`. It also adds a Start menu entry and launches the app.
- **Pin it:** right-click its taskbar button and choose **Pin to taskbar**, or find **Phone Bridge** in the Start menu.
- **Closing the window** hides it to the system tray (by the clock), and it keeps receiving from your iPhone. Click the tray icon to reopen it. To exit completely, right-click the tray icon and choose **Quit Phone Bridge**.
- **Start at login** is on by default. The app starts hidden in the tray. Toggle it from the tray menu with **Start when I log in**.
- **In the app:** links open in your browser, shared files open in their default app (Photos, PDF viewer…), and **Download** saves to your Downloads folder.
- **Data:** shared items, settings and the pairing key live in `%APPDATA%\Phone Bridge\data`.

> **Windows Firewall:** the first time the app runs, allow *Phone Bridge* on the network your Wi-Fi uses. If you missed the prompt, run this in an **admin** PowerShell:
> ```powershell
> netsh advfirewall firewall add rule name="Phone Bridge" dir=in action=allow program="$env:LOCALAPPDATA\Programs\Phone Bridge\Phone Bridge.exe"
> ```

### Without the app (plain Node)

`npm start` (or `start.bat`) runs only the server, with data in `./data`. Then use http://localhost:8787 in a browser. `install-startup.bat`, `start-hidden.vbs` and `stop.bat` are the older hidden-background setup. Don't run them at the same time as the desktop app, because both use port 8787.

## Pair your iPhone

1. Open http://localhost:8787 on the PC. It shows a QR code.
2. Point the iPhone **Camera** at the QR code and tap the link. That phone stays paired.
3. In Safari, tap Share → **Add to Home Screen**.

## Add the Share Sheet button

On the paired iPhone, open the Phone Bridge page and tap the **“Set up the Send to PC share button”** link, or go to `/setup.html`. It walks you through building two Shortcuts, with your address and key already filled in:

- **Send Text to PC**: works with text, links and Safari pages.
- **Send File to PC**: works with photos, PDFs and files.

## What happens

| Sent from | Result |
|---|---|
| iPhone → text or link | Copied to the Windows clipboard. A notification pops up and the item appears in the inbox. |
| iPhone → photo, PDF or file | Saved and shown in the inbox with a notification. HEIC photos are converted to JPEG. |
| PC → anything you type, paste, drag or attach | Appears on the iPhone's Phone Bridge page instantly. |

You can turn the clipboard copy and the notifications on or off from the PC page.

## Where things are stored

- Shared files: `data/files/`
- The item list: `data/items.json`
- Settings and the pairing key: `data/config.json`

To un-pair every device, delete the `token` line from `config.json` and restart. A new QR code will be generated.

## Troubleshooting

- **The phone can't load the page.** Make sure both devices are on the same Wi-Fi network, not a guest network. Check that the firewall rule exists and that the network is set to Private. The PC's address appears in the console window. If the PC's IP changes, scan the QR code again and update the two Shortcut URLs. Reserving the IP in your router prevents this.
- **The wrong address is in the QR code.** VPN or virtual adapters can confuse it. The console lists every address, so try the Wi-Fi one by hand: `http://<that-ip>:8787/pair?t=<token from config.json>`.
- Change the port with `"port"` in `data/config.json`.

## License

[MIT](LICENSE)
