# Com Tower Bot (Cloud Run)

The core service. A long-lived listener for AWBW turn events that holds a
websocket per active game, reads game/subscriber config from Firestore, asks the
dashboard to render the notification (text + hologram art), and sends it via the
Signal bridge. Also handles the in-Signal group commands (`/game`, `/iam`,
`/setplayer`, `/fun`, `/status`, …).

Entry point: `src/index.ts`.

## Runtime

- Node on Cloud Run with `minInstances=1` (stable sockets). Service name `com-tower-worker`.
- On a turn change it dedupes by turn key, calls `NOTIFY_RENDER_URL`, then sends
  via `SIGNAL_CLI_URL`. Sockets are recycled with backoff; a `/health` endpoint
  keeps the instance warm.

## Env

Required:

- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `SIGNAL_CLI_URL` — Signal bridge REST endpoint
- `SIGNAL_BOT_NUMBER` — the bridge’s Signal number
- `NOTIFY_RENDER_URL` — dashboard render endpoint, e.g. `https://com-tower.vercel.app/api/notify/render`

Optional: `AWBW_WS_BASE` (default `wss://awbw.amarriner.com`), `RENDER_BYPASS_TOKEN`,
`JOIN_SHIM_URL`/`JOIN_SHIM_SECRET`.

## Tournaments (optional)

`src/tournament.ts`: Battle Lab posts a tournament's events to `POST /tournament/event` (bearer
`TOURNAMENT_EVENTS_SECRET`). Com Tower posts the schedule, games starting, results and standings in
the chats that follow the tournament (`TOURNAMENT_ANNOUNCE_GROUP`, plus any group that ran
`/tournament follow`). With `TOURNAMENT_DMS=1` (off by default) it also DMs each player of a game that's ready on AWBW its join link and
password. A DM goes only to a Signal account that claimed that AWBW name and is a member of
`TOURNAMENT_PLAYERS_GROUP`. `GET /tournament/links` (same bearer) lists the AWBW names that would
get one.

- `TOURNAMENT_DRY_RUN`: on unless exactly `0`. Messages are logged with links and passwords masked, never sent.
- `TOURNAMENT_SEND_GAP_MS`: time between sends (default 4000).
- `TOURNAMENT_COMMAND=1` turns on `/tournament` in groups. With no argument it shows the standings and the next games; `me` or `<awbw name>` shows one player's games; `follow` and `unfollow` work only where an organizer is a member; `set <player> <player> <awbw id|none>` is for organizers only and needs `TOURNAMENT_KEY`. Settings: `TOURNAMENT_SLUG`, `TOURNAMENT_API` (Battle Lab's relay), `TOURNAMENT_SITE`, and `TOURNAMENT_OPERATORS` (comma-separated Signal ACIs or numbers).

## Deploy

The bot does **not** auto-deploy (no CI). Deploy manually from this directory:

```bash
gcloud run deploy com-tower-worker --source=. --region=us-central1
```

A bare source deploy rebuilds the image (the Node buildpack runs `npm run build`)
and preserves the existing env vars, secrets, and VPC config. For a first-time
deploy, `deploy.sh` documents the full env / Secret Manager mapping — note it
defaults `PROJECT_ID` and omits some live env (e.g. `JOIN_SHIM_*`), so prefer the
bare redeploy above for routine code changes.

## Signal identity

The bot does not bundle a Signal identity. The bridge loads the identity from a
GCS bucket (`gs://comtower-signal-identity/…`); grant the bridge’s service
account `roles/storage.objectViewer` on it.
