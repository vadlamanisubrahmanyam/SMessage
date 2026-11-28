# KinChat

A private, invite-only messenger for one family: text, voice notes and video messages over Wi-Fi or mobile data, on Android and iPhone. Messages and media are end-to-end encrypted on the phone; the family server only stores ciphertext.

- Design document: https://claude.ai/artifact/DADMY3EDxhMjbB5yV33p63
- Wireframes: https://claude.ai/artifact/UXH2ChFAXXX4fG73pX6KW6

```
KinChat/
├── app/                 Expo (SDK 58) + React Native + TypeScript, one codebase for Android and iOS
│   └── src/
│       ├── app/         Expo Router screens: join, chats, chat/[id], record-video, family
│       ├── components/  Voice note / video note players, hold-to-talk button
│       └── lib/         crypto, messaging (WebSocket + offline outbox), local SQLite, media, push
├── server/              Node 22 + Fastify REST API and WebSocket gateway, PostgreSQL
├── docker-compose.yml   db + minio for local dev; api + caddy added with --profile prod
└── Caddyfile            HTTPS reverse proxy for production
```

## What works in this scaffold

| Feature | Status |
| --- | --- |
| Create a family (first admin) / join with a 6-digit invite code | Done |
| Family group chat created automatically; 1:1 chats from the Family screen | Done |
| Text messages, end-to-end encrypted per recipient device | Done |
| Offline outbox: messages queue in SQLite and send on reconnect; catch-up of missed messages | Done |
| Voice notes: hold to record, encrypted upload, playback at 1× / 1.5× / 2× | Done |
| Video messages: front camera, up to 2 min, encrypted upload, round playback bubble | Done |
| Typing indicator, sent ticks | Done |
| Admin: invite codes, remove a member (revokes all their phones) | Done |
| Push notifications (sender name only, never content) | Wired; needs a development build + EAS project id |
| Read receipts, reactions, replies, Simple mode, family album | Not yet (see design doc roadmap) |
| Resumable chunked uploads, video compression | Not yet |

## Run it locally

You need Node 22+, Docker Desktop, and two phones (or one phone + an emulator) on the same Wi-Fi as your PC.

1. **Configure the server**
   ```powershell
   cd server
   copy .env.example .env
   ```
   Edit `server/.env`: set `JWT_SECRET`, both passwords, and replace `192.168.1.10` in `S3_ENDPOINT` with your PC's LAN IP (`ipconfig`).

2. **Start Postgres and MinIO** (from the `KinChat` folder)
   ```powershell
   docker compose --env-file server/.env up -d db minio
   ```

3. **Start the API** (creates tables and the media bucket on first start)
   ```powershell
   cd server
   npm run dev
   ```
   Check it: `http://<your-LAN-IP>:3000/health` should return `{"ok":true}`.

4. **Start the app**
   ```powershell
   cd app
   npx expo start
   ```
   Scan the QR code with Expo Go. On the join screen set the server address to `http://<your-LAN-IP>:3000`.
   The first person taps **Create a family**; everyone else gets an invite code from **Family → Create invite code**.

Expo Go is enough for text, voice and video. Push notifications need a development build:
`npx eas-cli@latest build --profile development` (after `npx eas-cli@latest init` adds the project id to `app.json`).

## Deploy for the family

1. Rent a small VPS (2 vCPU / 4 GB), point a domain such as `chat.example.com` at it, install Docker.
2. Create a Cloudflare R2 bucket and API token; put its endpoint and keys in `server/.env` (`S3_FORCE_PATH_STYLE=false`).
3. Set `DOMAIN` in `server/.env`, then:
   ```powershell
   docker compose --env-file server/.env --profile prod up -d --build
   ```
4. Build the apps with EAS and share them via TestFlight (iPhone) and the Play internal testing track (Android).
   Members enter `https://chat.example.com` as the server address.

## Security notes

- Keys: each phone makes an X25519 key pair; the secret key stays in iOS Keychain / Android Keystore (`expo-secure-store`).
- Messages are sealed per recipient device with NaCl `box` (X25519 + XSalsa20-Poly1305) via `tweetnacl`, which runs in Expo Go.
  The design doc names libsodium and AES-GCM; this uses the same NaCl family of primitives. Plan: native libsodium for speed on large videos, and MLS or the Signal protocol for forward secrecy (v2).
- Media is encrypted with a random key per file (NaCl `secretbox`); the key travels inside the encrypted message.
- The server checks on every request and socket that the device is still active, so removing a lost phone takes effect immediately.
- Invite codes are single use, expire after 48 h, are stored hashed, and joining is rate limited to 10 attempts per minute per IP.
- Each member has a safety number on the Family screen to compare in person.
