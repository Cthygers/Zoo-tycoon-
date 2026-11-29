# Multiplayer server (Versus + zoo visits)

## Live test server

- URL: **https://zoo.167-233-53-67.sslip.io** (health: `/healthz`)
- Host: grokbuild (`167.233.53.67`), app in `~/apps/wildhaven`, container `wildhaven-api-1`, localhost port `127.0.0.1:8797`.
- HTTPS by the shared Caddy container (`mapper-caddy-1`), site file `/opt/caddy-sites/wildhaven.caddy`.
- **No DNS record needed**: `sslip.io` resolves `zoo.167-233-53-67.sslip.io` to `167.233.53.67` by itself, and Caddy gets the certificate automatically. A custom domain (e.g. `api.yourdomain`) can replace it later: that needs one `A` record → `167.233.53.67` (approval required) and a change of the Caddy site name and `VITE_API_BASE`.

### Deploy / update

```sh
# from a checkout of this repo
tar --exclude=./node_modules --exclude=./server/node_modules --exclude=./android --exclude=./dist --exclude=./.git -czf /tmp/wh.tgz .
scp /tmp/wh.tgz grokbot@167.233.53.67:/tmp/
ssh grokbot@167.233.53.67 'cd ~/apps/wildhaven && tar xzf /tmp/wh.tgz && cd server &&
  docker compose -f docker-compose.yml -f docker-compose.grokbuild.yml up -d --build'
curl https://zoo.167-233-53-67.sslip.io/healthz
```

`server/.env` on grokbuild (not committed):

```
GOOGLE_CLIENT_IDS=
ALLOW_DEVICE_SIGNIN=1
CONTACT_EMAIL=cvtsoftwareapps@gmail.com
ALLOWED_ORIGINS=https://localhost
VERSUS_LENGTHS=30,60,90,120
CADDY_NETWORK=mapper_default
```

Caddy site (`/opt/caddy-sites/wildhaven.caddy`), reload with
`docker exec mapper-caddy-1 caddy validate --config /etc/caddy/Caddyfile && docker exec mapper-caddy-1 caddy reload --config /etc/caddy/Caddyfile`:

```
zoo.167-233-53-67.sslip.io {
  request_body { max_size 2MB }
  header { Strict-Transport-Security "max-age=31536000"; X-Content-Type-Options nosniff; Referrer-Policy no-referrer; -Server }
  reverse_proxy wildhaven-api-1:8080
}
```

The database lives in the compose volume (backups every 6 h inside it).

## Signing in: device accounts (now) and Google (later)

There is no Google OAuth client yet, so the server runs with `ALLOW_DEVICE_SIGNIN=1`:

- The phone makes a random 256-bit secret (`wh2:device-secret`), sends it to `POST /v1/auth/device`, and the account is `device:<sha256(secret)>`. No email is stored.
- Deleting the account (Settings) sends the same secret as the "grown-up check".
- **Risk:** the secret is the account. Uninstalling the app or clearing its data loses the account (zoos stay on the phone as Guest saves only if not cleared). Google sign-in fixes this.

When a Google client exists, the app prefers Google and only falls back to the device sign-in if Google is unavailable.

### Google OAuth setup (for later; in the cvtsoftwareapps@gmail.com Google Cloud)

1. Create a project (e.g. "Wildhaven"), then **OAuth consent screen**: External, app name Wildhaven, support/contact email, scopes `openid email profile`, add test users while in Testing.
2. **Credentials → Create OAuth client → Web application**. Its client id goes into `GOOGLE_CLIENT_IDS` (server `.env`) and `VITE_GOOGLE_WEB_CLIENT_ID` (app build).
3. **Create OAuth client → Android**, package `com.wildhaven.zoo`, with the **SHA-1** of the *app signing key* (Play Console → Test and release → App integrity → App signing). Make a second Android client with the upload key's SHA-1 (same page) for sideloaded builds.
4. Restart the API with the new `.env`; build the app with the web client id.

## Building the app for multiplayer

The app talks to the server only when built with these env vars:

```
VITE_API_BASE=https://zoo.167-233-53-67.sslip.io
VITE_DEVICE_SIGNIN=1
# later: VITE_GOOGLE_WEB_CLIENT_ID=<web client id>
```

```sh
VITE_API_BASE=https://zoo.167-233-53-67.sslip.io VITE_DEVICE_SIGNIN=1 npm run build
npx cap sync android
cd android && ./gradlew bundleRelease     # needs the upload keystore, see docs/RELEASING.md
```

- Bump `versionCode` in `android/app/build.gradle` above the last Play upload (15 → 16+).
- `.github/workflows/play-internal.yml` currently refuses `VITE_*` variables (it builds the offline game). To ship a multiplayer build from CI it must pass the two variables above, and the repo needs the `WILDHAVEN_UPLOAD_*` signing secrets.

## Checking it end to end

```sh
WH_API=https://zoo.167-233-53-67.sslip.io npx vitest run -c scripts/live/vitest.config.ts
```

Two throwaway device accounts sign in, play a coded Versus match, turn sharing on, list and open each other's zoos, then delete themselves.

On phones: both install the multiplayer build → Versus → (sign in: "Play online") → one creates a match and reads out the 6-letter code, the other joins with it. For visits each player turns on "Let friends visit my zoo".
