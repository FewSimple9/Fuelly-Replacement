# MPG backup server (Unraid)

A one-file Node service that keeps the latest backup from the app plus a history of older copies.
Only the phone writes to it, with a shared token. No accounts, no database.

## Install on Unraid

1. Open the Unraid terminal and fetch the script:

       mkdir -p /mnt/user/appdata/mpg-backup/data
       wget -O /mnt/user/appdata/mpg-backup/server.js \
         https://raw.githubusercontent.com/FewSimple9/Fuelly-Replacement/main/server/server.js

2. Docker tab, Add Container (use the Advanced View):
   - Name: `mpg-backup`
   - Repository: `node:22-alpine`
   - Network type: Bridge, add a Port: container 8787, host 8787
   - Path: container `/app` -> host `/mnt/user/appdata/mpg-backup` (read only is fine)
   - Path: container `/data` -> host `/mnt/user/appdata/mpg-backup/data` (read/write)
   - Path (for HTTPS): container `/certs` -> host `/boot/config/ssl/certs` (read only)
   - Variable `TOKEN`: a long random string, for example from a password manager (12+ characters)
   - Variable `PEM_FILE`: the combined certificate file name inside `/certs`, for example `/certs/yourname_unraid_bundle.pem`
   - Variable `ALLOW_ORIGIN`: `https://fewsimple9.github.io`
   - Post Arguments: `node /app/server.js`
3. Apply, then check the container log for "MPG backup server on https port 8787".

## HTTPS

The app is served over HTTPS, and iOS will not let it call a plain `http://` server. Two ways to get a certificate without
owning a domain:

- Unraid's own certificate: Settings > Management Access > "Provision" a certificate (it issues a
  `<hash>.myunraid.net` name that resolves to your server's local address). Mount `/boot/config/ssl/certs` as above and
  use that name in the app: `https://<hash>.myunraid.net:8787`.
- Your own domain with a reverse proxy (Nginx Proxy Manager) and the DNS challenge.

Test from a computer first: `curl -H "Authorization: Bearer YOUR_TOKEN" https://<name>:8787/health` should print `{"ok":true,...}`.

## Where the backups go

`/mnt/user/appdata/mpg-backup/data/latest.json` is the newest copy. `data/history/` holds older copies (60 by default,
a new one each time the data changes). Every file is a normal app backup you can import with Backup > Choose file.

The server refuses to replace a real backup with an empty one, so a wiped phone cannot erase your server copy.
