# Com Tower

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

**Turn notifications for [Advance Wars By Web](https://awbw.amarriner.com)** — get a Signal, Discord or Slack alert when it’s your turn.

```
Day 12. ExamplePlayer, you’re up. https://awbw.amarriner.com/game.php?games_id=123456
```

**Live app:** [com-tower.vercel.app](https://com-tower.vercel.app)

---

## Platforms

| Platform | Status | How it works |
|----------|--------|--------------|
| **Signal** | supported; the shared instance runs it | Add the bot to the game's Signal group (or DM it); commands are typed: `/game <link>` |
| **Discord** | supported (self-host: [SELF_HOST.md › Discord](SELF_HOST.md#discord)) | Invite the bot to a server; use its slash commands in a channel: `/game link:<link>`, `/iam awbw_name:<name>`. Turn pings mention your Discord account, and turn videos upload as files (up to 10 MB) |
| **Slack** | supported (self-host: [SELF_HOST.md › Slack](SELF_HOST.md#slack)) | Add the app to a channel; type `/comtower game <link>`, or mention it: `@Com Tower game <link>`. Turn pings mention your Slack account and upload the video |
| **Peachy** | supported (self-host: [deploy/peachy](deploy/peachy/README.md)) | Add the bot to a group; pick commands from Peachy's command picker |

Every platform has the same commands, game watching and alert text. Each runs as its own worker
against the same database; a channel's id carries its platform (`discord:…`, `slack:…`), so
nothing mixes.

## Get started

The steps below are for Signal; on Discord and Slack it's the same commands, typed as above.

Com Tower is a Signal bot. Add it to your AWBW game’s group chat (or DM it one-on-one), bind your game, and it posts when turns change.

1. **Message Com Tower on Signal** — its Signal username is on the [homepage](https://com-tower.vercel.app). Then add it to your game’s Signal group, or just keep the one-on-one chat.
2. **Bind the game** — in that chat, run `/game <AWBW link>`. Whoever runs it first becomes the **mod**.
3. **Turn on notifications** for the group in Signal (or run `/iam <your_awbw_name>` for a personal @ping on your turn).
4. **Play** — Com Tower watches the game and posts when a named player's turn starts (everyone's turn, until someone has run `/iam`). With fun mode on (the default) each post carries a highlight reel of the moves since the last post.

Send `/help` in the group for the full command list.

### Commands

| Command | Who | What |
|---------|-----|------|
| `/game <link>` | mod | Watch an AWBW game |
| `/iam <awbw_name>` | anyone | Get an @ping on your turn |
| `/setplayer @x <name>` | mod | Map a member to an AWBW player |
| `/players` | anyone | Show the roster |
| `/fun [on\|off]` | mod | Turn highlight reels on or off |
| `/notify [named\|all]` | mod | Ping only named players' turns (default) or every turn |
| `/pings [smart\|reel]` | mod | `smart`: each ping shows what changed most (the reel, the odds chart, a stat card, council or alliance news where a game has any, or text with a chart of the game so far); `reel` (default): a reel every time |
| `/status` | anyone | Current watch state |
| `/sync` | anyone | Check AWBW now; post if a turn was missed |
| `/reel` | anyone | Record the last turn's video again and post it |
| `/recap [game] [fresh]` | anyone | The game so far in its biggest moments, as one video. Name any AWBW game (link or id) to recap that one, watched or not, in a group or a DM; a game Com Tower hasn't seen is fetched from AWBW first (slower, 3 new games a day per chat) |
| `/language [lang\|off]` | anyone | List everyone's caption language, or set yours (after `/iam`) |
| `/turntime` | anyone | How long each player takes per turn |
| `/stop` | mod | Stop watching |
| `/ping` | anyone | Connectivity check |

On Discord each command is a slash command with named fields (`/setplayer member:@x awbw_name:<name>`);
on Slack it follows `/comtower` (`/comtower setplayer @x <name>`).

**Mods** can change the game, stop watching, turn fun mode and every-turn pings on or off, and manage player mappings. The first person to run `/game` in a group is the mod; mods can add others with `/addmod @x`.

**Which turns ping** (`/notify`): by default only the turns of players named in the chat (`/iam`, `/setplayer`). Seats nobody claimed, such as bots, move quietly, and the next named player's ping covers them. A chat where nobody is named yet gets every turn. `/notify all` pings every turn.

**Fun mode** (`/fun`, on by default) attaches a turn highlight reel to each ping: the board replaying the moves since the last ping, with commentary, ending on the player to move. When bots moved in between, it's one reel of all their moves. `/fun off` sends plain text and no reels. (A self-hosted Com Tower without a [turn-video service](SELF_HOST.md#turn-videos-optional) attaches a unit or CO image instead.)

**Stuck?** Run `/status` to see whether the bot is watching your game. If turns aren’t coming through, try `/sync` once, or `/stop` then `/game` again to re-bind.

---

## Host your own Com Tower

The hosted app at [com-tower.vercel.app](https://com-tower.vercel.app) is a **shared instance** — one Signal account, one worker, one database. That’s great for trying Com Tower or running a single game, but every group routes through the same bot.

**Self-hosting** gives you your own stack:

- **Your own Signal account** — your games don’t add load to the shared bot
- **Your own data** — isolated Firebase project, your players and games only
- **Same experience** — players still add the bot to a group and run `/game`; all the same commands
- **Fork-friendly** — Com Tower is AGPL; fork the repo, set env vars, deploy

Good fit if you run a league, juggle many concurrent games, or want full control over uptime and configuration.

**→ [SELF_HOST.md](SELF_HOST.md)** — step-by-step deploy guide (Firebase, Vercel, Cloud Run, Signal bridge). Point an AI assistant at that file if you want help wiring it up.

---

## Architecture

Com Tower is **primarily a bot**. Two deployables:

- **`bot/`** — the core service (Cloud Run). Holds long-lived AWBW websocket connections, triggers on turn change, asks the dashboard for notification text/art, and sends via a messaging backend (`bot/src/messaging/`): a **Signal bridge** (signal-cli), Peachy's bot SDK, a **Discord** bot (discord.js, Gateway) or a **Slack** app (Bolt, Socket Mode). One worker serves one platform. Handles in-chat `/game`, `/iam`, `/fun`, `/status`, etc.
- **`dashboard/`** — companion web app (Next.js on Vercel). Google auth, patch management, invite/CAPTCHA flow, activity feed, and `/api/notify/render` (message text + hologram image).

| Directory     | Purpose |
|---------------|---------|
| `bot/`        | Cloud Run: Firestore listeners, AWBW websockets, render calls, Signal send, group commands. |
| `dashboard/`  | Next.js (Vercel): UI, Firebase auth, API routes, notify renderer. |
| `scripts/`    | Operator helpers (Signal group-id lookup, etc.). |

The **Signal bridge** (signal-cli REST) is separate infrastructure — the bot reaches it via `SIGNAL_CLI_URL`.

**Data (Firestore):** `groupGames`, `patches`, `users`, `messages`, `patchActivity`, `captchaChallenges`.

**Flow:** User binds a game in Signal (`/game`) → bot opens an AWBW websocket → on turn change, bot calls dashboard `NOTIFY_RENDER_URL` → bot sends via Signal bridge → activity logged to Firestore.

### Analytics

The hosted Com Tower counts how it's used, with [PostHog](https://posthog.com), so we can tell what's
worth building next: which commands are used, how many games groups watch, and whether turn
videos and recaps come back. Each event carries a one-way hash of the group's or channel's id (never
the id itself), the public AWBW game id, the chat platform (`signal`, `discord`, `slack`…), and small
labels (which command, whether a video came back).
**Never** message text, phone numbers, Signal, Discord or Slack account ids, or names. Commands we don't recognise are
counted as "other". The code is [`bot/src/analytics.ts`](bot/src/analytics.ts).

A self-hosted Com Tower sends nothing: analytics is on only when its operator sets `POSTHOG_KEY`.

---

## Contributor guide

### Setup

1. Fork and clone the repo.
2. Follow [SELF_HOST.md](SELF_HOST.md) with a dev Firebase project (dashboard + bot env vars).
3. `cd dashboard && npm install && npm run dev` — runs at http://localhost:3000. UI works without a running bot if Firestore is populated.
4. To test the bot locally, run it with env pointing at your Firestore and a Signal bridge.

### Codebase overview

- **Dashboard:** Next.js App Router. Main UI is `dashboard/src/app/page.tsx`; API routes under `dashboard/src/app/api/`. Firebase client in `dashboard/src/lib/firebase.ts`, admin in `dashboard/src/lib/firebase-admin.ts`. Notification renderer (text plus hologram image): `dashboard/src/app/api/notify/render/route.ts`.
- **Bot:** Single entry `bot/src/index.ts` — Firestore listeners, AWBW websocket per game, render call, Signal send, group commands.

### Making changes

- **Dashboard:** Follow existing patterns (React hooks, Tailwind). Run `npm run lint` in `dashboard/`.
- **Bot:** TypeScript; keep env and error handling consistent with current style.
- **API contracts:** If you change `/api/notify/render`, `/api/game/...`, or invite/captcha routes, update the bot and callers.

### Submitting changes

1. Open an issue or discussion first for larger changes.
2. Branch from `main`, focused commits, PR with what and why.
3. Ensure the app still builds and patch → bot → Signal → messages flow works.

---

## License

Com Tower is licensed under the [GNU Affero General Public License v3.0](LICENSE). See [LICENSE](LICENSE) for the full text.
