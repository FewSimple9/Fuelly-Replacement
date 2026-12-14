# MPG Tracker (PWA)

Static files only. No server, no accounts. All data lives in the phone's IndexedDB.

Host the folder over HTTPS once (GitHub Pages, Cloudflare Pages, Netlify Drop), open the URL in Safari on the iPhone,
Share > Add to Home Screen. After the first load it runs fully offline, with or without a VPN.
Back up regularly from the Backup tab.

## Versions

The version shows at the bottom of the Stats and Backup tabs. Small change: 1.1.1. Medium change: 1.2. Big change: 2.0.
When it changes, update `VERSION` in `app.js` and the cache name in `sw.js`.
