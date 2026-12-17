# RS32 Bot

One bot for both RS32 servers: the main RS32 server and **RS32 Red Sabers | Recruiting**, connected to the **Aegis Portal**.

## Security: same levels as the Aegis Portal

Everything that isn't public info checks the person's **Aegis Portal account**, using the same tiers: Member < COCOM < FORSCOM < STRATCOM.
- No portal account (or a switched-off one) = only the public commands (`/about`, `/units`, `/ranks`, `/command`, `/template`, `/portal`).
- The portal does the checking, not the bot, so nobody can get more through Discord than they have on the portal.
- Roster rules match the portal: anyone with an account sees the basics, **COCOM and up** also see notes and Discord IDs, and **only STRATCOM** can change the roster.
- Every protected action goes in the portal's change log as "name (Discord bot)".
- Answers from the portal (roster, calendar) are only shown to the person who asked.
- If the portal can't be reached, protected commands are refused rather than let through.

| Command | Needs on the portal |
|---|---|
| `/about` `/units` `/ranks` `/command` `/template` `/portal` | nothing (public) |
| `/roster`, `/loa`, op sign-up buttons | Member |
| `/interview` `/accept` `/decline` | Member, plus the Recruiter role in the recruiting server |
| `/calendar`, `/op` | COCOM |
| `/promote` (and roster changes from `/accept`) | STRATCOM |
| Server tools: `/help` `/ping` `/serverinfo` `/userinfo` `/avatar` `/roll` `/coinflip` `/rank` `/leaderboard` `/tag show` `/suggest`, opening a ticket | nothing (public) |
| `/poll` `/remind` | Member |
| `/warn` `/warnings` `/timeout` `/untimeout` `/purge` `/slowmode` `/lock` `/unlock` `/nick`, `/announce` `/embed` `/giveaway` `/rolemenu` `/ticketpanel` `/tag add` `/tag remove` | COCOM |
| `/kick` `/ban` `/unban` `/clearwarnings` | FORSCOM |
| `/setup`, `/xp` | STRATCOM |

Moderation also follows Discord's role order: you can't warn, time out, kick, ban or rename someone whose top role is the same as or above yours. Role menus, the auto-role and level roles refuse any role with moderator or admin powers, RS32 rank roles and the recruiting roles, so nobody can give themselves power by clicking a button.

You can change these levels in the `security` part of **config.js**.

The bot talks to the portal through `https://www.aegis-portal.space/api/bot` with a shared secret. It never sees the portal's database.

## What it does

### Recruiting server
- **New application posts:** when someone posts in #applications, the bot tags the post *Pending* and pings @Recruiter.
- **New members** get the **Applicant** role.
- **Recruiter commands** (only Recruiter and Recruiting Staff can use them):
  - `/interview applicant when room`: tags the post *Interview booked*, posts the time, DMs the applicant and logs it in #interview-log.
  - `/accept applicant note`: gives **Accepted** (unlocks #welcome-aboard), tags the post, DMs them the main RS32 invite and logs it.
  - `/decline applicant reason`: tags the post *Declined*, closes and locks it, DMs them and logs it.

### Main RS32 server
- **Accepted recruits get the Recruit role automatically** when they join, and a welcome message in #welcome.
- `/op name when ao brief ping`: posts an operation with **Attending / Maybe / Can't make it** buttons. Everyone can click one, and the lists update live. Officers only (needs Manage Events).
- `/loa from until reason`: anyone can post a leave of absence to #loa.
- `/promote member rank reason`: swaps their rank role and announces it in #promotions. Officers only (needs Manage Roles). The rank box suggests ranks as you type.

### Both servers
- `/about`, `/units`, `/ranks`, `/command`: RS32 info cards.
- `/template`: the application template.

### Server tools (both servers, like BotGhost but no music)
- **Moderation:** `/warn` `/warnings` `/clearwarnings` `/timeout` `/untimeout` `/kick` `/ban` `/unban` `/purge` `/slowmode` `/lock` `/unlock` `/nick`. Everything goes in **#mod-log**, and people get a DM when warned, kicked or banned.
- **AutoMod:** removes Discord invite links, blocked words and mass pings, and times out anyone flooding messages for 2 minutes. Staff (Manage Messages) are skipped. Change it with `/setup automod`.
- **Server logs** in **#bot-logs:** edited and deleted messages, joins and leaves, role and nickname changes, bans, voice joins and leaves, tickets.
- **Welcome and leave messages** and an **auto-role**: off until you switch them on with `/setup welcome`, `/setup leave`, `/setup autorole`.
- **Levels:** people earn XP for chatting (once a minute, so spam doesn't count). `/rank`, `/leaderboard`, level-up messages, and roles at set levels (`/setup levelrole`).
- **Tickets:** `/ticketpanel` posts an **Open a ticket** button. Each ticket is a private thread with the person and staff (Recruiter by default, change with `/setup tickets`), with a **Close** button.
- **Role menus:** `/rolemenu` posts buttons people click to get or drop a role (up to 5 per menu).
- **Embeds from JSON:** `/embed file channel edit` posts a message from a .json file (made on discohook.org or exported from BotGhost; single embeds and lists of embeds work too). Give `edit` a message ID to replace an earlier bot post. Pings of @everyone and roles only work if you have Mention Everyone. See **embed-example.json**.
- **Community:** `/announce` (embed, optional ping and image), `/poll` (Discord's own polls), `/suggest` (posts to **#suggestions** with votes and a discussion thread), `/giveaway start | end | reroll`, `/remind`, `/tag` saved replies.
- **Info and fun:** `/help` `/serverinfo` `/userinfo` `/avatar` `/ping` `/roll` `/coinflip`.
- **Settings:** `/setup show` shows everything. Starting values are in the `features` part of **config.js**.

Make text channels named **#bot-logs**, **#mod-log** and **#suggestions** (staff only for the two logs), or point the bot at other channels with `/setup logs`, `/setup modlog` and `/setup suggestions`. Warnings, XP, tags, giveaways and reminders are saved in **data.json** next to the bot; keep that file if you move the bot.

Roles and channels are found **by name**. If a name in your main server is different (say your ops channel is `#ops-board`), change it in **config.js**. Anything the bot can't find is skipped and listed in the window when it starts. The text of the info cards is in **info.js**.

## Setup (about 10 minutes)

### 1. Create the bot in Discord
1. Go to https://discord.com/developers/applications and click **New Application**. Name it **RS32**.
2. Optional: on **General Information**, upload the RS32 patch as the app icon.
3. Open the **Bot** tab:
   - Click **Reset Token**, then **Copy**. This is the bot's password: don't share it or post it anywhere.
   - Turn on **Server Members Intent** and **Message Content Intent**, then save. (The bot won't start without both.)
4. Open the **OAuth2** tab and copy the **Client ID**.

### 2. Add the bot to both servers
Open this link with your Client ID in place of `CLIENT_ID`. Do it twice: once for the recruiting server, once for the main RS32 server.

```
https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot+applications.commands&permissions=8
```

`permissions=8` is Administrator, so the bot can see private channels and hand out roles without extra setup.

Then in each server go to **Server Settings > Roles** and drag the bot's role **above** the roles it gives out:
- Recruiting server: above **Accepted** and **Applicant**.
- Main server: above **Recruit** and all the rank roles.

### 3. Fill in the settings
On your PC, `.env` is already made in this folder with the portal secret filled in. (If you're setting up somewhere else, copy `.env.example` to `.env`.) Fill in:
- `DISCORD_TOKEN`: the token from step 1.
- `MAIN_GUILD_ID`: the main server's ID. Turn on **Developer Mode** (User Settings > Advanced), then right-click the main server's icon > **Copy Server ID**.

### 4. Switch on the portal connection
1. Upload the new `rs32-app-upload` folder to Vercel (it has the bot connection, Aegis Portal Update 22).
2. In Vercel, open the portal project > **Settings > Environment Variables**, add `BOT_API_SECRET`, and paste the long `PORTAL_SECRET` value from this folder's `.env`. Redeploy.

The secret is a password between the bot and the portal: never post it anywhere. To change it, put a new long random value in both places.

### 5. Run it
You need Node.js 20.6 or newer (you have it). Open a terminal in this folder and run:

```powershell
npm install
```

```powershell
npm start
```

When it says **"Connected to the Aegis Portal"** and **"RS32 Bot is online"**, it's working. Try `/portal` to see your level. Type `/` in either server to see the commands.

The bot is only online while that window is open and your PC is on. To keep it online 24/7, run it on an always-on PC or a bot host: any host that runs Node.js works. Upload this folder without `node_modules` and `.env`, set the `.env` values as environment variables on the host, and use `node bot.js` as the start command.

## Hosting on GitHub + Railway
1. Put the bot on GitHub from the **zip**, not this folder: the zip has no `.env` and no `node_modules`. Uploading files on the GitHub website ignores `.gitignore`, so never drag `.env` in. The token and portal secret must never be on GitHub.
2. On Railway: **New Project > Deploy from GitHub repo**, pick the repo. It runs `npm start` by itself.
3. In the Railway service open **Variables** and add the same values as your `.env`: `DISCORD_TOKEN`, `RECRUIT_GUILD_ID`, `MAIN_GUILD_ID`, `MAIN_INVITE`, `PORTAL_URL`, `PORTAL_SECRET`.
4. So warnings, XP, tags, giveaways and reminders survive restarts: right-click the service > **Attach Volume**, mount path `/data`, then add the variable `BOT_DATA_FILE=/data/data.json`.
5. Deploy. The **Deploy Logs** should say "Connected to the Aegis Portal" and "RS32 Bot is online". Stop the copy on your PC so two bots don't answer at once.