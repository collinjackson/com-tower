// Choose this worker's messaging backend from the environment.
//
//   MESSAGING_PLATFORM  the platform this worker serves; stored on the group games it binds.
//                       Default "peachy" for the peachy-bot backend, else "signal".
//   MESSAGING_BACKEND   the implementation. Default "signal-cli-rest", which serves any bridge
//                       answering signal-cli-rest-api's HTTP API (Signal, or Peachy's older
//                       `peachy daemon`). "peachy-bot" runs Peachy's bot SDK in this process.
//                       "discord" and "slack" are those platforms' bots; with no Signal bridge
//                       set, DISCORD_TOKEN or SLACK_BOT_TOKEN alone picks one.
//
// signal-cli-rest settings:
//   SIGNAL_CLI_URL      bridge base URL
//   SIGNAL_BOT_NUMBER   the bot's id on the bridge (for Signal, its phone number)
//   SIGNAL_CLI_TOKEN    optional; sent as a Bearer token
//   SIGNAL_CLI_NO_AUTH  "1" to skip Google OIDC for an https bridge on a private network
//
// peachy-bot settings (see deploy/peachy/README.md):
//   PEACHY_BOT_STORE_KEY       the store key (a secret), or
//   PEACHY_BOT_STORE_KEY_FILE  a 0600 file holding it
//   PEACHY_BOT_DB              the SQLite store's path (default ./data/bot.db), or
//   PEACHY_BOT_DATABASE_URL    a Postgres store instead (needs the optional `pg` package)
//   PEACHY_CONNECT_CODE        a one-time Connect code, for a first start with an empty store
//
// discord settings (see SELF_HOST.md "Discord"):
//   DISCORD_TOKEN              the bot token (a secret)
//   DISCORD_APP_ID             the application id
//   DISCORD_GUILD_ID           optional; register the slash commands in this one server (instant)
//   DISCORD_REGISTER_COMMANDS  "0" to skip registering them at start
//   DISCORD_DM_ONLY            "1": only the DM commands, in DMs only, installable to an account
//   DISCORD_MAX_UPLOAD_BYTES   optional; default 10 MiB
//
// slack settings (see SELF_HOST.md "Slack"):
//   SLACK_BOT_TOKEN            the bot token, xoxb-… (a secret)
//   SLACK_APP_TOKEN            an app-level token, xapp-…, with connections:write (Socket Mode)
//   SLACK_COMMAND              optional; the slash command's name (default /comtower)
//
// To add a platform with its own API, write a MessagingBackend and add a case below.

import { Bot } from '@peachysocial/bot';
import { backendKind, messagingPlatform, type MessagingBackend } from './backend.js';
import { DiscordBackend } from './discord.js';
import { discordGateway, discordRest } from './discord-live.js';
import { SlackBackend } from './slack.js';
import { slackClient, slackReceiver } from './slack-live.js';
import { PeachyBotBackend } from './peachy-bot.js';
import { SignalCliRestBackend } from './signal-cli-rest.js';

export * from './backend.js';
export { SignalCliRestBackend } from './signal-cli-rest.js';
export { PeachyBotBackend } from './peachy-bot.js';
export { DiscordBackend } from './discord.js';
export { SlackBackend } from './slack.js';

/** The configured backend, or null when it isn't configured (the worker then only watches
 *  games and can't send). */
export function createBackendFromEnv(env: NodeJS.ProcessEnv = process.env): MessagingBackend | null {
  const platform = messagingPlatform(env);
  const kind = backendKind(env);
  switch (kind) {
    case 'signal-cli-rest': {
      if (!env.SIGNAL_CLI_URL || !env.SIGNAL_BOT_NUMBER) return null;
      return new SignalCliRestBackend({
        platform,
        url: env.SIGNAL_CLI_URL,
        botId: env.SIGNAL_BOT_NUMBER,
        token: env.SIGNAL_CLI_TOKEN,
        noAuth: env.SIGNAL_CLI_NO_AUTH === '1',
      });
    }
    case 'peachy-bot': {
      if (!env.PEACHY_BOT_STORE_KEY && !env.PEACHY_BOT_STORE_KEY_FILE) return null;
      if ((env.SCALING_MODE || 'singleton') !== 'singleton') {
        throw new Error('MESSAGING_BACKEND=peachy-bot runs one bot device: use SCALING_MODE=singleton and one replica');
      }
      const dbPath = env.PEACHY_BOT_DB || './data/bot.db';
      const bot = new Bot({
        store: env.PEACHY_BOT_DATABASE_URL ? Bot.postgres(env.PEACHY_BOT_DATABASE_URL) : Bot.sqlite(dbPath),
        storeKey: env.PEACHY_BOT_STORE_KEY_FILE
          ? Bot.keyFile(env.PEACHY_BOT_STORE_KEY_FILE)
          : env.PEACHY_BOT_STORE_KEY!,
        connectCode: env.PEACHY_CONNECT_CODE || undefined,
        logContent: false,
        // Com Tower answers in its own words; in a group the sender's phone says it didn't answer.
        failureReply: null,
        // A slow chart shouldn't count as a failed try: a retry would run the command again.
        handlerTimeoutMs: 600_000,
      });
      return new PeachyBotBackend({
        platform,
        bot,
        onFatal: (err) => {
          console.error(`[${platform}] the Peachy bot stopped: ${err.message}`);
          // Let the host restart the process (or say so): nothing more arrives.
          process.exit(1);
        },
      });
    }
    case 'discord': {
      const token = env.DISCORD_TOKEN?.trim();
      const appId = env.DISCORD_APP_ID?.trim();
      if (!token || !appId) return null;
      const max = Number(env.DISCORD_MAX_UPLOAD_BYTES);
      return new DiscordBackend({
        platform,
        appId,
        rest: discordRest(token),
        gateway: () => discordGateway(token, platform),
        guildId: env.DISCORD_GUILD_ID?.trim() || undefined,
        registerCommands: env.DISCORD_REGISTER_COMMANDS !== '0',
        dmOnly: env.DISCORD_DM_ONLY === '1',
        maxUploadBytes: Number.isFinite(max) && max > 0 ? max : undefined,
      });
    }
    case 'slack': {
      const token = env.SLACK_BOT_TOKEN?.trim();
      if (!token) return null;
      const appToken = env.SLACK_APP_TOKEN?.trim();
      if (!appToken) console.warn(`[${platform}] SLACK_APP_TOKEN not set: turn pings go out, but commands aren't received`);
      return new SlackBackend({
        platform,
        client: slackClient(token),
        receiver: appToken ? () => slackReceiver(token, appToken, platform) : undefined,
        command: env.SLACK_COMMAND?.trim() || undefined,
      });
    }
    default:
      throw new Error(`Unknown MESSAGING_BACKEND "${kind}"`);
  }
}
