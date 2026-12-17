// Server tools for the RS32 Bot (everything a BotGhost-style bot does, except music):
// moderation + mod log, server logs, welcome / leave messages, auto-role, automod, levels and XP,
// tickets, button role menus, tags, polls, giveaways, suggestions, announcements, reminders, info and fun.
//
// Security: every command is checked against the person's Aegis Portal tier (config.security), the same
// as the rest of the bot. On top of that, moderation follows Discord's role order: you can't act on
// someone whose top role is the same as or above yours, and nobody can hand out powerful roles by menu.

const {
  ChannelType,
  PermissionFlagsBits: P,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
} = require('discord.js');
const config = require('./config');
const store = require('./store');

const F = config.features;
const RED = 0xe5383b;
const GREY = 0x99aab5;

// ---------- small helpers ----------

// "10m", "2h", "1d12h", "1w" -> milliseconds (null if it can't be read)
function duration(text) {
  const units = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
  const parts = [...String(text).toLowerCase().matchAll(/(\d+)\s*([smhdw])/g)];
  if (!parts.length || parts.map((p) => p[0]).join('').length !== String(text).replace(/\s/g, '').length) return null;
  const ms = parts.reduce((sum, [, n, u]) => sum + Number(n) * units[u], 0);
  return ms > 0 ? ms : null;
}
const stamp = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const fill = (text, member) =>
  text
    .replaceAll('{user}', `<@${member.id}>`)
    .replaceAll('{username}', member.user.username)
    .replaceAll('{server}', member.guild.name)
    .replaceAll('{count}', String(member.guild.memberCount));
const cut = (s, n = 1024) => (s && s.length > n ? `${s.slice(0, n - 1)}â€¦` : s || 'â€‹');

// Per-server settings: the defaults from config.js, changed by /setup.
function settings(guildId) {
  const s = store.section('settings', guildId);
  return {
    welcome: s.welcome ?? F.welcome,
    leave: s.leave ?? F.leave,
    logChannel: s.logChannel ?? F.logChannel,
    modLogChannel: s.modLogChannel ?? F.modLogChannel,
    suggestionsChannel: s.suggestionsChannel ?? F.suggestionsChannel,
    levels: { ...F.levels, ...s.levels },
    automod: { ...F.automod, ...s.automod },
    autoRole: s.autoRole ?? null,
    levelRoles: s.levelRoles ?? {},
    ticketStaffRole: s.ticketStaffRole ?? F.ticketStaffRole,
  };
}
function setSetting(guildId, key, value) {
  store.section('settings', guildId)[key] = value;
  store.save();
}

// Settings hold either a channel ID (set with /setup) or a channel name (from config.js).
function channel(guild, idOrName) {
  if (!idOrName) return null;
  const c = guild.channels.cache.get(idOrName) ?? guild.channels.cache.find((x) => x.name === idOrName && x.isTextBased());
  return c?.isTextBased() ? c : null;
}
const send = (guild, idOrName, payload) => channel(guild, idOrName)?.send({ allowedMentions: { parse: [] }, ...payload }).catch(() => {});
const log = (guild, embed) => send(guild, settings(guild.id).logChannel, { embeds: [embed] });
const modLog = (guild, embed) => send(guild, settings(guild.id).modLogChannel, { embeds: [embed] });

// Can `mod` act on `target`? Server owner always can; otherwise mod's top role must be higher.
function outranks(mod, target) {
  if (mod.id === mod.guild.ownerId) return true;
  if (target.id === mod.guild.ownerId) return false;
  return mod.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

// Roles nobody may give themselves from a menu: anything with power, plus ranks and RS32's own roles.
const POWER = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageMessages, P.ManageWebhooks,
  P.BanMembers, P.KickMembers, P.ModerateMembers, P.MentionEveryone, P.ManageThreads, P.ManageEvents, P.ManageNicknames];
const PROTECTED = new Set([
  ...config.main.rankRoles, config.main.recruitRole, ...Object.values(config.recruiting.roles),
].map((n) => n.toLowerCase()));
function menuRoleProblem(role, me, by) {
  if (role.id === role.guild.id) return '@everyone can\'t be in a menu.';
  if (role.managed) return `${role.name} belongs to a bot or integration.`;
  if (POWER.some((p) => role.permissions.has(p))) return `${role.name} has moderator or admin powers.`;
  if (PROTECTED.has(role.name.toLowerCase())) return `${role.name} is an RS32 rank or recruiting role; those are given by /promote and /accept.`;
  if (me.roles.highest.comparePositionTo(role) <= 0) return `${role.name} is above the bot's role.`;
  if (by.id !== by.guild.ownerId && by.roles.highest.comparePositionTo(role) <= 0) return `${role.name} is above your own top role.`;
  return null;
}

// Levels: the same curve most level bots use. XP to go from level n to n+1 = 5nÂ² + 50n + 100.
const need = (n) => 5 * n * n + 50 * n + 100;
function levelOf(xp) {
  let level = 0;
  let left = xp;
  while (left >= need(level)) left -= need(level++);
  return { level, into: left, next: need(level) };
}
const bar = (a, b, len = 14) => 'â–°'.repeat(Math.round((a / b) * len)) + 'â–±'.repeat(len - Math.round((a / b) * len));

// ---------- commands ----------

const user = (o, name = 'member', desc = 'Who', req = true) => o.setName(name).setDescription(desc).setRequired(req);
const commands = [
  // info and fun
  new SlashCommandBuilder().setName('help').setDescription('Everything the RS32 Bot can do'),
  new SlashCommandBuilder().setName('ping').setDescription('Check the bot is awake'),
  new SlashCommandBuilder().setName('serverinfo').setDescription('About this server'),
  new SlashCommandBuilder().setName('userinfo').setDescription('About a member').addUserOption((o) => user(o, 'member', 'Who', false)),
  new SlashCommandBuilder().setName('avatar').setDescription('Show someone\'s avatar').addUserOption((o) => user(o, 'member', 'Who', false)),
  new SlashCommandBuilder().setName('roll').setDescription('Roll dice, e.g. 2d6').addStringOption((o) => o.setName('dice').setDescription('Like 1d20 or 2d6 (default 1d6)')),
  new SlashCommandBuilder().setName('coinflip').setDescription('Heads or tails'),

  // levels
  new SlashCommandBuilder().setName('rank').setDescription('Your level and XP').addUserOption((o) => user(o, 'member', 'Who', false)),
  new SlashCommandBuilder().setName('leaderboard').setDescription('Top 10 by XP'),
  new SlashCommandBuilder().setName('xp').setDescription('Change someone\'s XP').setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('set').setDescription('Set their XP').addUserOption((o) => user(o)).addIntegerOption((o) => o.setName('amount').setDescription('XP').setRequired(true).setMinValue(0).setMaxValue(10_000_000)))
    .addSubcommand((s) => s.setName('reset').setDescription('Reset their XP to 0').addUserOption((o) => user(o))),

  // moderation
  new SlashCommandBuilder().setName('warn').setDescription('Warn a member').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => user(o)).addStringOption((o) => o.setName('reason').setDescription('Why').setRequired(true)),
  new SlashCommandBuilder().setName('warnings').setDescription('See someone\'s warnings').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => user(o)),
  new SlashCommandBuilder().setName('clearwarnings').setDescription('Clear someone\'s warnings').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => user(o)),
  new SlashCommandBuilder().setName('timeout').setDescription('Time someone out').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => user(o)).addStringOption((o) => o.setName('length').setDescription('e.g. 10m, 2h, 1d (max 28d)').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Why')),
  new SlashCommandBuilder().setName('untimeout').setDescription('End a timeout').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => user(o)),
  new SlashCommandBuilder().setName('kick').setDescription('Kick a member').setDefaultMemberPermissions(P.KickMembers)
    .addUserOption((o) => user(o)).addStringOption((o) => o.setName('reason').setDescription('Why')),
  new SlashCommandBuilder().setName('ban').setDescription('Ban someone').setDefaultMemberPermissions(P.BanMembers)
    .addUserOption((o) => user(o)).addStringOption((o) => o.setName('reason').setDescription('Why'))
    .addIntegerOption((o) => o.setName('delete_days').setDescription('Delete their messages from the last 0 to 7 days').setMinValue(0).setMaxValue(7)),
  new SlashCommandBuilder().setName('unban').setDescription('Unban someone by user ID').setDefaultMemberPermissions(P.BanMembers)
    .addStringOption((o) => o.setName('user_id').setDescription('Their Discord user ID').setRequired(true)).addStringOption((o) => o.setName('reason').setDescription('Why')),
  new SlashCommandBuilder().setName('purge').setDescription('Delete recent messages here').setDefaultMemberPermissions(P.ManageMessages)
    .addIntegerOption((o) => o.setName('count').setDescription('How many (1 to 100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => user(o, 'from', 'Only messages from this person', false)),
  new SlashCommandBuilder().setName('slowmode').setDescription('Set slowmode here').setDefaultMemberPermissions(P.ManageChannels)
    .addStringOption((o) => o.setName('length').setDescription('e.g. 5s, 1m, 1h, or off').setRequired(true)),
  new SlashCommandBuilder().setName('lock').setDescription('Stop everyone sending messages here').setDefaultMemberPermissions(P.ManageChannels)
    .addStringOption((o) => o.setName('reason').setDescription('Why')),
  new SlashCommandBuilder().setName('unlock').setDescription('Let everyone send messages here again').setDefaultMemberPermissions(P.ManageChannels),
  new SlashCommandBuilder().setName('nick').setDescription('Change someone\'s nickname').setDefaultMemberPermissions(P.ManageNicknames)
    .addUserOption((o) => user(o)).addStringOption((o) => o.setName('nickname').setDescription('New nickname (leave empty to reset)').setMaxLength(32)),

  // community
  new SlashCommandBuilder().setName('announce').setDescription('Post an announcement').setDefaultMemberPermissions(P.MentionEveryone)
    .addChannelOption((o) => o.setName('channel').setDescription('Where').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addStringOption((o) => o.setName('message').setDescription('The announcement (use \\n for a new line)').setRequired(true).setMaxLength(4000))
    .addStringOption((o) => o.setName('title').setDescription('Title').setMaxLength(256))
    .addRoleOption((o) => o.setName('ping').setDescription('Role to ping'))
    .addStringOption((o) => o.setName('image').setDescription('Image link (https)')),
  new SlashCommandBuilder().setName('embed').setDescription('Post an embed from a JSON file (Discohook / BotGhost format)').setDefaultMemberPermissions(P.ManageMessages)
    .addAttachmentOption((o) => o.setName('file').setDescription('The .json file').setRequired(true))
    .addChannelOption((o) => o.setName('channel').setDescription('Where (default: here)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addStringOption((o) => o.setName('edit').setDescription('Message ID of an earlier bot post to replace instead')),
  new SlashCommandBuilder().setName('poll').setDescription('Start a poll')
    .addStringOption((o) => o.setName('question').setDescription('The question').setRequired(true).setMaxLength(300))
    .addStringOption((o) => o.setName('options').setDescription('Answers split by ; e.g. "Saturday; Sunday; Both"').setRequired(true))
    .addIntegerOption((o) => o.setName('hours').setDescription('How long it runs (default 24)').setMinValue(1).setMaxValue(768))
    .addBooleanOption((o) => o.setName('multiple').setDescription('Allow more than one answer')),
  new SlashCommandBuilder().setName('suggest').setDescription('Make a suggestion')
    .addStringOption((o) => o.setName('idea').setDescription('Your suggestion').setRequired(true).setMaxLength(2000)),
  new SlashCommandBuilder().setName('remind').setDescription('Remind you about something')
    .addStringOption((o) => o.setName('in').setDescription('e.g. 30m, 2h, 1d').setRequired(true))
    .addStringOption((o) => o.setName('about').setDescription('What to remind you about').setRequired(true).setMaxLength(500)),
  new SlashCommandBuilder().setName('giveaway').setDescription('Giveaways').setDefaultMemberPermissions(P.ManageEvents)
    .addSubcommand((s) => s.setName('start').setDescription('Start a giveaway')
      .addStringOption((o) => o.setName('prize').setDescription('What they win').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('length').setDescription('e.g. 1h, 2d').setRequired(true))
      .addIntegerOption((o) => o.setName('winners').setDescription('How many winners (default 1)').setMinValue(1).setMaxValue(20)))
    .addSubcommand((s) => s.setName('end').setDescription('End a giveaway now').addStringOption((o) => o.setName('message_id').setDescription('The giveaway message ID').setRequired(true)))
    .addSubcommand((s) => s.setName('reroll').setDescription('Pick new winners').addStringOption((o) => o.setName('message_id').setDescription('The giveaway message ID').setRequired(true))),
  new SlashCommandBuilder().setName('tag').setDescription('Saved replies')
    .addSubcommand((s) => s.setName('show').setDescription('Post a saved reply').addStringOption((o) => o.setName('name').setDescription('Tag name').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('All tags'))
    .addSubcommand((s) => s.setName('add').setDescription('Add or change a tag')
      .addStringOption((o) => o.setName('name').setDescription('Short name').setRequired(true).setMaxLength(32))
      .addStringOption((o) => o.setName('content').setDescription('What it says (use \\n for a new line)').setRequired(true).setMaxLength(2000)))
    .addSubcommand((s) => s.setName('remove').setDescription('Delete a tag').addStringOption((o) => o.setName('name').setDescription('Tag name').setRequired(true).setAutocomplete(true))),
  new SlashCommandBuilder().setName('rolemenu').setDescription('Post buttons people click to get roles').setDefaultMemberPermissions(P.ManageRoles)
    .addStringOption((o) => o.setName('title').setDescription('Menu title').setRequired(true).setMaxLength(256))
    .addRoleOption((o) => o.setName('role1').setDescription('Role').setRequired(true))
    .addRoleOption((o) => o.setName('role2').setDescription('Role'))
    .addRoleOption((o) => o.setName('role3').setDescription('Role'))
    .addRoleOption((o) => o.setName('role4').setDescription('Role'))
    .addRoleOption((o) => o.setName('role5').setDescription('Role'))
    .addStringOption((o) => o.setName('description').setDescription('Text above the buttons').setMaxLength(1000)),
  new SlashCommandBuilder().setName('ticketpanel').setDescription('Post the "Open a ticket" button here').setDefaultMemberPermissions(P.ManageChannels)
    .addStringOption((o) => o.setName('title').setDescription('Panel title').setMaxLength(256))
    .addStringOption((o) => o.setName('description').setDescription('Panel text').setMaxLength(1000)),

  // settings
  new SlashCommandBuilder().setName('setup').setDescription('Server tool settings').setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) => s.setName('show').setDescription('Show the current settings'))
    .addSubcommand((s) => s.setName('logs').setDescription('Server log channel').addChannelOption((o) => o.setName('channel').setDescription('Leave empty to turn off').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('modlog').setDescription('Moderation log channel').addChannelOption((o) => o.setName('channel').setDescription('Leave empty to turn off').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('welcome').setDescription('Welcome message ({user} {username} {server} {count})')
      .addChannelOption((o) => o.setName('channel').setDescription('Leave empty to turn off').addChannelTypes(ChannelType.GuildText))
      .addStringOption((o) => o.setName('message').setDescription('The message').setMaxLength(1500)))
    .addSubcommand((s) => s.setName('leave').setDescription('Leave message ({username} {server} {count})')
      .addChannelOption((o) => o.setName('channel').setDescription('Leave empty to turn off').addChannelTypes(ChannelType.GuildText))
      .addStringOption((o) => o.setName('message').setDescription('The message').setMaxLength(1500)))
    .addSubcommand((s) => s.setName('autorole').setDescription('Role everyone gets when they join').addRoleOption((o) => o.setName('role').setDescription('Leave empty to turn off')))
    .addSubcommand((s) => s.setName('suggestions').setDescription('Where /suggest posts').addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('levels').setDescription('Levels and level-up messages')
      .addBooleanOption((o) => o.setName('on').setDescription('Levels on or off').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('Where level-ups are announced (empty = where they happened)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('levelrole').setDescription('Give a role at a level (no role = remove)')
      .addIntegerOption((o) => o.setName('level').setDescription('Level').setRequired(true).setMinValue(1).setMaxValue(500))
      .addRoleOption((o) => o.setName('role').setDescription('Role')))
    .addSubcommand((s) => s.setName('automod').setDescription('Automatic moderation')
      .addBooleanOption((o) => o.setName('invites').setDescription('Remove Discord invite links'))
      .addBooleanOption((o) => o.setName('spam').setDescription('Time out people who flood messages'))
      .addIntegerOption((o) => o.setName('max_mentions').setDescription('Most people one message can ping (0 = no limit)').setMinValue(0).setMaxValue(50))
      .addStringOption((o) => o.setName('words').setDescription('Blocked words split by commas ("none" clears)').setMaxLength(1000)))
    .addSubcommand((s) => s.setName('tickets').setDescription('Who answers tickets').addRoleOption((o) => o.setName('staff').setDescription('Staff role').setRequired(true))),
];

// Which config.security entry a command uses.
function securityKey(interaction) {
  const sub = interaction.options.getSubcommand(false);
  if (interaction.commandName === 'tag' && (sub === 'add' || sub === 'remove')) return 'tagedit';
  return interaction.commandName;
}

const NAMES = new Set(commands.map((c) => c.name));

// ---------- the bot gives the context it needs ----------

let ctx; // { client, allowed, EPHEMERAL }

function setup(context) {
  ctx = context;
  const { client } = ctx;

  // Timers: giveaways ending and reminders due.
  setInterval(() => tick().catch((e) => console.warn('Timer:', e.message)), 15_000);

  client.on(Events.GuildMemberAdd, async (member) => {
    const s = settings(member.guild.id);
    if (s.welcome.channel) send(member.guild, s.welcome.channel, { content: fill(s.welcome.message, member), allowedMentions: { users: [member.id] } });
    if (s.autoRole) {
      const role = member.guild.roles.cache.get(s.autoRole);
      if (role) await member.roles.add(role, 'Auto-role').catch((e) => console.warn('Auto-role:', e.message));
    }
    log(member.guild, new EmbedBuilder().setColor(0x3ba55d).setAuthor({ name: 'Member joined', iconURL: member.user.displayAvatarURL() })
      .setDescription(`<@${member.id}> (${member.user.tag})\nAccount made ${stamp(member.user.createdTimestamp)}`).setFooter({ text: `ID ${member.id}` }).setTimestamp());
  });

  client.on(Events.GuildMemberRemove, (member) => {
    const s = settings(member.guild.id);
    if (s.leave.channel) send(member.guild, s.leave.channel, { content: fill(s.leave.message, member) });
    log(member.guild, new EmbedBuilder().setColor(GREY).setAuthor({ name: 'Member left', iconURL: member.user.displayAvatarURL() })
      .setDescription(`<@${member.id}> (${member.user.tag})`).setFooter({ text: `ID ${member.id}` }).setTimestamp());
  });

  client.on(Events.GuildMemberUpdate, (before, after) => {
    if (before.partial) return;
    const added = after.roles.cache.filter((r) => !before.roles.cache.has(r.id));
    const removed = before.roles.cache.filter((r) => !after.roles.cache.has(r.id));
    const lines = [];
    if (before.nickname !== after.nickname) lines.push(`Nickname: ${before.nickname ?? 'none'} â†’ ${after.nickname ?? 'none'}`);
    if (added.size) lines.push(`Roles added: ${added.map((r) => r.name).join(', ')}`);
    if (removed.size) lines.push(`Roles removed: ${removed.map((r) => r.name).join(', ')}`);
    if (lines.length) log(after.guild, new EmbedBuilder().setColor(0x5865f2).setAuthor({ name: 'Member updated', iconURL: after.user.displayAvatarURL() })
      .setDescription(`<@${after.id}>\n${lines.join('\n')}`).setTimestamp());
  });

  client.on(Events.GuildBanAdd, (ban) => log(ban.guild, new EmbedBuilder().setColor(RED).setTitle('Banned').setDescription(`${ban.user.tag} (${ban.user.id})`).setTimestamp()));
  client.on(Events.GuildBanRemove, (ban) => log(ban.guild, new EmbedBuilder().setColor(0x3ba55d).setTitle('Unbanned').setDescription(`${ban.user.tag} (${ban.user.id})`).setTimestamp()));

  client.on(Events.MessageDelete, (m) => {
    if (!m.guild || m.partial || m.author?.bot) return;
    log(m.guild, new EmbedBuilder().setColor(RED).setAuthor({ name: 'Message deleted', iconURL: m.author.displayAvatarURL() })
      .setDescription(`From <@${m.author.id}> in <#${m.channelId}>\n${cut(m.content, 3800)}`)
      .addFields(...(m.attachments.size ? [{ name: 'Attachments', value: cut(m.attachments.map((a) => a.name).join(', ')) }] : [])).setTimestamp());
  });

  client.on(Events.MessageUpdate, (before, after) => {
    if (!after.guild || before.partial || after.author?.bot || before.content === after.content) return;
    log(after.guild, new EmbedBuilder().setColor(0xf0b232).setAuthor({ name: 'Message edited', iconURL: after.author.displayAvatarURL() })
      .setDescription(`From <@${after.author.id}> in <#${after.channelId}> Â· [jump](${after.url})`)
      .addFields({ name: 'Before', value: cut(before.content) }, { name: 'After', value: cut(after.content) }).setTimestamp());
  });

  client.on(Events.VoiceStateUpdate, (before, after) => {
    if (before.channelId === after.channelId || !after.member) return;
    const what = !before.channelId ? `joined ðŸ”Š ${after.channel.name}` : !after.channelId ? `left ðŸ”Š ${before.channel.name}` : `moved ðŸ”Š ${before.channel.name} â†’ ${after.channel.name}`;
    log(after.guild, new EmbedBuilder().setColor(GREY).setDescription(`<@${after.member.id}> ${what}`).setTimestamp());
  });

  client.on(Events.MessageCreate, async (m) => {
    if (!m.guild || m.author.bot || m.webhookId || !m.member) return;
    try {
      if (await automod(m)) return;
      await giveXp(m);
    } catch (e) {
      console.warn('Message check:', e.message);
    }
  });
}

// ---------- automod ----------

const recent = new Map(); // `${guild}:${user}` -> timestamps
async function automod(m) {
  if (m.member.permissions.has(P.ManageMessages)) return false; // staff are trusted
  const a = settings(m.guild.id).automod;
  let why = null;
  const text = m.content.toLowerCase();
  if (a.invites && /(discord\.gg|discord(app)?\.com\/invite)\/\w+/i.test(m.content)) why = 'Discord invite link';
  else if (a.maxMentions && m.mentions.users.size + m.mentions.roles.size > a.maxMentions) why = `Too many mentions (${m.mentions.users.size + m.mentions.roles.size})`;
  else if (a.words?.length && a.words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text))) why = 'Blocked word';

  if (!why && a.spam) {
    const key = `${m.guild.id}:${m.author.id}`;
    const now = Date.now();
    const times = (recent.get(key) ?? []).filter((t) => now - t < 5000);
    times.push(now);
    recent.set(key, times);
    if (times.length >= 7) {
      recent.delete(key);
      if (m.member.moderatable) await m.member.timeout(2 * 60_000, 'AutoMod: message flood').catch(() => {});
      await m.channel.bulkDelete(m.channel.messages.cache.filter((x) => x.author.id === m.author.id && now - x.createdTimestamp < 10_000), true).catch(() => {});
      modLog(m.guild, new EmbedBuilder().setColor(RED).setTitle('AutoMod: timed out 2 minutes').setDescription(`<@${m.author.id}> flooded <#${m.channelId}>.`).setTimestamp());
      return true;
    }
  }
  if (!why) return false;
  await m.delete().catch(() => {});
  const note = await m.channel.send({ content: `<@${m.author.id}>, your message was removed: ${why.toLowerCase()}.`, allowedMentions: { users: [m.author.id] } }).catch(() => null);
  if (note) setTimeout(() => note.delete().catch(() => {}), 6000);
  addWarning(m.guild.id, m.author.id, 'AutoMod', why);
  modLog(m.guild, new EmbedBuilder().setColor(RED).setTitle(`AutoMod: ${why}`).setDescription(`<@${m.author.id}> in <#${m.channelId}>\n${cut(m.content, 1500)}`).setTimestamp());
  return true;
}

// ---------- levels ----------

async function giveXp(m) {
  const s = settings(m.guild.id);
  if (!s.levels.enabled) return;
  const levels = store.section('levels', m.guild.id);
  const me = (levels[m.author.id] ??= { xp: 0, last: 0 });
  if (Date.now() - me.last < 60_000) return; // one reward a minute, so spam doesn't level you up
  const before = levelOf(me.xp).level;
  me.xp += 15 + Math.floor(Math.random() * 11);
  me.last = Date.now();
  store.save();
  const after = levelOf(me.xp).level;
  if (after <= before) return;
  await applyLevelRoles(m.member, after);
  const where = channel(m.guild, s.levels.channel) ?? m.channel;
  where.send({ content: `ðŸŽ–ï¸ <@${m.author.id}> reached **level ${after}**!`, allowedMentions: { users: [m.author.id] } }).catch(() => {});
}

async function applyLevelRoles(member, level) {
  const roles = Object.entries(settings(member.guild.id).levelRoles)
    .filter(([lvl]) => Number(lvl) <= level)
    .map(([, id]) => member.guild.roles.cache.get(id))
    .filter((r) => r && !member.roles.cache.has(r.id));
  if (roles.length) await member.roles.add(roles, `Reached level ${level}`).catch((e) => console.warn('Level role:', e.message));
}

// ---------- warnings ----------

function addWarning(guildId, userId, by, reason) {
  const w = store.section('warnings', guildId);
  (w[userId] ??= []).push({ by, reason, at: Date.now() });
  store.save();
  return w[userId].length;
}

// ---------- giveaways and reminders ----------

async function tick() {
  if (!ctx) return;
  const now = Date.now();
  for (const g of store.list('giveaways')) if (!g.ended && g.ends <= now) await endGiveaway(g);
  const reminders = store.list('reminders');
  const due = reminders.filter((r) => r.at <= now);
  if (!due.length) return;
  for (const r of due) {
    reminders.splice(reminders.indexOf(r), 1);
    const text = `â° <@${r.user}>, reminder: ${r.text}`;
    const ch = await ctx.client.channels.fetch(r.channel).catch(() => null);
    const sent = ch ? await ch.send({ content: text, allowedMentions: { users: [r.user] } }).catch(() => null) : null;
    if (!sent) await ctx.client.users.fetch(r.user).then((u) => u.send(text)).catch(() => {});
  }
  store.save();
}

function pick(list, n) {
  const pool = [...list];
  const out = [];
  while (pool.length && out.length < n) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out;
}

function giveawayEmbed(g) {
  return new EmbedBuilder()
    .setColor(g.ended ? GREY : 0xf0b232)
    .setTitle(`ðŸŽ ${g.prize}`)
    .setDescription(
      g.ended
        ? `Ended ${stamp(g.ends)}\nWinner${g.winners > 1 ? 's' : ''}: ${g.picked.length ? g.picked.map((id) => `<@${id}>`).join(', ') : 'nobody entered'}`
        : `Click **Enter** to join. Ends ${stamp(g.ends)}\nWinners: ${g.winners}`,
    )
    .addFields({ name: 'Entries', value: String(g.entrants.length), inline: true }, { name: 'Hosted by', value: `<@${g.host}>`, inline: true });
}
const giveawayRow = (ended) =>
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('gw:enter').setLabel(ended ? 'Ended' : 'Enter').setEmoji('ðŸŽ‰').setStyle(ButtonStyle.Success).setDisabled(ended));

async function endGiveaway(g, reroll = false) {
  g.ended = true;
  g.picked = pick(g.entrants, g.winners);
  store.save();
  const ch = await ctx.client.channels.fetch(g.channel).catch(() => null);
  if (!ch) return;
  const msg = await ch.messages.fetch(g.id).catch(() => null);
  if (msg) await msg.edit({ embeds: [giveawayEmbed(g)], components: [giveawayRow(true)] }).catch(() => {});
  await ch.send({
    content: g.picked.length ? `ðŸŽ‰ ${reroll ? 'New winner' : 'Congratulations'} ${g.picked.map((id) => `<@${id}>`).join(', ')}! You won **${g.prize}**.` : `Nobody entered the **${g.prize}** giveaway.`,
    allowedMentions: { users: g.picked },
  }).catch(() => {});
}

// ---------- buttons ----------

async function handleButton(i) {
  const { EPHEMERAL } = ctx;
  const id = i.customId;

  if (id.startsWith('role:')) {
    const role = i.guild.roles.cache.get(id.slice(5));
    const me = i.guild.members.me;
    if (!role) return i.reply({ content: 'That role no longer exists.', ...EPHEMERAL });
    // Checked again on every click, in case the role was given powers after the menu was posted.
    const problem = menuRoleProblem(role, me, me);
    if (problem) return i.reply({ content: `I can't give that role any more: ${problem}`, ...EPHEMERAL });
    const has = i.member.roles.cache.has(role.id);
    await (has ? i.member.roles.remove(role, 'Role menu') : i.member.roles.add(role, 'Role menu'));
    return i.reply({ content: has ? `Removed **${role.name}**.` : `You now have **${role.name}**.`, ...EPHEMERAL });
  }

  if (id === 'gw:enter') {
    const g = store.list('giveaways').find((x) => x.id === i.message.id);
    if (!g || g.ended) return i.reply({ content: 'This giveaway has ended.', ...EPHEMERAL });
    const inIt = g.entrants.includes(i.user.id);
    g.entrants = inIt ? g.entrants.filter((x) => x !== i.user.id) : [...g.entrants, i.user.id];
    store.save();
    await i.update({ embeds: [giveawayEmbed(g)] });
    return i.followUp({ content: inIt ? 'You left the giveaway.' : 'You\'re in. Good luck!', ...EPHEMERAL });
  }

  if (id === 'ticket:open') {
    const open = store.section('tickets', i.guild.id);
    const existing = open[i.user.id] ? await i.guild.channels.fetch(open[i.user.id]).catch(() => null) : null;
    if (existing && !existing.archived) return i.reply({ content: `You already have a ticket open: <#${existing.id}>`, ...EPHEMERAL });
    await i.deferReply(EPHEMERAL);
    const thread = await i.channel.threads.create({
      name: `ticket-${i.user.username}`.slice(0, 90),
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 10080,
      reason: `Ticket for ${i.user.tag}`,
    });
    await thread.members.add(i.user.id);
    const staff = staffRole(i.guild);
    await thread.send({
      content: `<@${i.user.id}>${staff ? ` <@&${staff.id}>` : ''}`,
      embeds: [new EmbedBuilder().setColor(RED).setTitle('Ticket').setDescription('Tell us what you need and someone will be with you soon. Press **Close** when you\'re done.')],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:close').setLabel('Close').setEmoji('ðŸ”’').setStyle(ButtonStyle.Danger))],
      allowedMentions: { users: [i.user.id], roles: staff ? [staff.id] : [] },
    });
    open[i.user.id] = thread.id;
    store.save();
    log(i.guild, new EmbedBuilder().setColor(0x5865f2).setTitle('Ticket opened').setDescription(`<@${i.user.id}> Â· <#${thread.id}>`).setTimestamp());
    return i.editReply(`Your ticket is open: <#${thread.id}>`);
  }

  if (id === 'ticket:close') {
    const open = store.section('tickets', i.guild.id);
    const owner = Object.keys(open).find((k) => open[k] === i.channelId);
    const staff = staffRole(i.guild);
    const isStaff = i.member.permissions.has(P.ManageThreads) || (staff && i.member.roles.cache.has(staff.id));
    if (i.user.id !== owner && !isStaff) return i.reply({ content: 'Only the person who opened this or staff can close it.', ...EPHEMERAL });
    await i.reply({ content: `ðŸ”’ Closed by <@${i.user.id}>.`, allowedMentions: { parse: [] } });
    if (owner) delete open[owner];
    store.save();
    log(i.guild, new EmbedBuilder().setColor(GREY).setTitle('Ticket closed').setDescription(`<#${i.channelId}> closed by <@${i.user.id}>`).setTimestamp());
    await i.channel.setLocked(true).catch(() => {});
    await i.channel.setArchived(true).catch(() => {});
    return;
  }
  return false;
}

function staffRole(guild) {
  const s = settings(guild.id).ticketStaffRole;
  return (s && (guild.roles.cache.get(s) ?? guild.roles.cache.find((r) => r.name === s))) || guild.roles.cache.find((r) => r.name === config.recruiting.roles.recruiter) || null;
}

// ---------- embeds from JSON ----------

// Accepts the usual formats: a Discohook / BotGhost message ({ content, embeds: [...] }), a Discohook
// backup ({ messages: [{ data: {...} }] }), a list of embeds, or one embed on its own.
function buildMessage(json) {
  let data = json;
  if (data && Array.isArray(data.messages)) data = data.messages[0]?.data ?? data.messages[0];
  if (Array.isArray(data)) data = { embeds: data };
  else if (data && !('embeds' in data) && !('content' in data) && ['title', 'description', 'fields', 'image', 'author', 'footer'].some((k) => k in data)) data = { embeds: [data] };
  if (!data || typeof data !== 'object') return { error: 'I couldn\'t find a message or embed in that file.' };
  const content = typeof data.content === 'string' && data.content.trim() ? data.content.slice(0, 2000) : undefined;
  const raw = Array.isArray(data.embeds) ? data.embeds : [];
  if (raw.length > 10) return { error: 'A message can have up to 10 embeds.' };
  let embeds;
  try {
    embeds = raw.map((e) => {
      const x = { ...e };
      if (typeof x.color === 'string') x.color = parseInt(x.color.replace('#', ''), 16) || undefined;
      if (x.timestamp === true) x.timestamp = new Date().toISOString();
      return new EmbedBuilder(x).toJSON();
    });
  } catch (e) {
    return { error: `Something in the embed isn't right: ${e.message}` };
  }
  const total = embeds.reduce((n, e) => n + JSON.stringify([e.title, e.description, e.fields, e.footer?.text, e.author?.name]).length, 0);
  if (total > 6500) return { error: 'That\'s too much text; Discord allows about 6000 characters per message.' };
  if (!content && !embeds.length) return { error: 'The file has no text and no embeds.' };
  return { message: { content, embeds } };
}

// ---------- slash commands ----------

async function handleCommand(i) {
  const { EPHEMERAL, allowed } = ctx;
  const { guild, commandName: name } = i;
  const sub = i.options.getSubcommand(false);
  const gate = await allowed(i, securityKey(i), `/${name}${sub ? ` ${sub}` : ''}`);
  if (!gate.ok) return i.reply({ content: gate.error, ...EPHEMERAL });
  const me = guild.members.me;

  // ----- info and fun -----
  if (name === 'help') {
    return i.reply({ ...EPHEMERAL, embeds: [new EmbedBuilder().setColor(RED).setTitle('RS32 Bot').setDescription('Commands marked with a level need that level on the Aegis Portal. Use `/portal` to see yours.').addFields(
      { name: 'RS32', value: '`/about` `/units` `/ranks` `/command` `/template` `/portal` Â· `/roster` Member Â· `/calendar` `/op` COCOM Â· `/promote` STRATCOM Â· `/loa` Member' },
      { name: 'Recruiting', value: '`/interview` `/accept` `/decline` (Recruiters)' },
      { name: 'Moderation', value: '`/warn` `/warnings` `/timeout` `/untimeout` `/purge` `/slowmode` `/lock` `/unlock` `/nick` COCOM Â· `/kick` `/ban` `/unban` `/clearwarnings` FORSCOM' },
      { name: 'Community', value: '`/poll` `/remind` Member Â· `/suggest` `/tag show` everyone Â· `/announce` `/giveaway` `/rolemenu` `/ticketpanel` `/tag add` COCOM' },
      { name: 'Levels', value: '`/rank` `/leaderboard` everyone Â· `/xp` STRATCOM' },
      { name: 'Info and fun', value: '`/serverinfo` `/userinfo` `/avatar` `/ping` `/roll` `/coinflip`' },
      { name: 'Settings', value: '`/setup` STRATCOM: logs, mod log, welcome, leave, auto-role, levels, level roles, automod, tickets, suggestions' },
    )] });
  }
  if (name === 'ping') return i.reply({ content: `Pong. ${Math.round(i.client.ws.ping)} ms.`, ...EPHEMERAL });
  if (name === 'serverinfo') {
    await guild.fetch();
    return i.reply({ embeds: [new EmbedBuilder().setColor(RED).setTitle(guild.name).setThumbnail(guild.iconURL()).addFields(
      { name: 'Members', value: String(guild.memberCount), inline: true },
      { name: 'Channels', value: String(guild.channels.cache.size), inline: true },
      { name: 'Roles', value: String(guild.roles.cache.size - 1), inline: true },
      { name: 'Owner', value: `<@${guild.ownerId}>`, inline: true },
      { name: 'Boosts', value: String(guild.premiumSubscriptionCount ?? 0), inline: true },
      { name: 'Created', value: stamp(guild.createdTimestamp, 'D'), inline: true },
    )], allowedMentions: { parse: [] } });
  }
  if (name === 'userinfo') {
    const u = i.options.getUser('member') ?? i.user;
    const m = await guild.members.fetch(u.id).catch(() => null);
    return i.reply({ embeds: [new EmbedBuilder().setColor(m?.displayColor || RED).setTitle(u.tag).setThumbnail(u.displayAvatarURL()).addFields(
      { name: 'Account made', value: stamp(u.createdTimestamp, 'D'), inline: true },
      ...(m ? [{ name: 'Joined', value: stamp(m.joinedTimestamp, 'D'), inline: true }, { name: 'Top role', value: `${m.roles.highest}`, inline: true },
        { name: `Roles (${m.roles.cache.size - 1})`, value: cut(m.roles.cache.filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).map(String).join(' ')) }] : []),
    ).setFooter({ text: `ID ${u.id}` })], allowedMentions: { parse: [] } });
  }
  if (name === 'avatar') {
    const u = i.options.getUser('member') ?? i.user;
    return i.reply({ embeds: [new EmbedBuilder().setColor(RED).setTitle(u.username).setImage(u.displayAvatarURL({ size: 1024 }))] });
  }
  if (name === 'roll') {
    const m = (i.options.getString('dice') ?? '1d6').toLowerCase().match(/^(\d{1,2})?d(\d{1,4})$/);
    if (!m) return i.reply({ content: 'Write dice like 1d20 or 2d6.', ...EPHEMERAL });
    const n = Math.min(Number(m[1] ?? 1), 20);
    const sides = Math.max(Number(m[2]), 2);
    const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
    return i.reply(`ðŸŽ² ${n}d${sides}: ${rolls.join(' + ')}${n > 1 ? ` = **${rolls.reduce((a, b) => a + b, 0)}**` : ''}`);
  }
  if (name === 'coinflip') return i.reply(`ðŸª™ **${Math.random() < 0.5 ? 'Heads' : 'Tails'}**`);

  // ----- levels -----
  if (name === 'rank') {
    const u = i.options.getUser('member') ?? i.user;
    const levels = store.section('levels', guild.id);
    const xp = levels[u.id]?.xp ?? 0;
    const l = levelOf(xp);
    const position = Object.values(levels).filter((x) => x.xp > xp).length + 1;
    return i.reply({ embeds: [new EmbedBuilder().setColor(RED).setAuthor({ name: u.username, iconURL: u.displayAvatarURL() }).setDescription(
      `**Level ${l.level}** Â· Rank #${position}\n${bar(l.into, l.next)} ${l.into} / ${l.next} XP\nTotal: ${xp} XP`,
    )] });
  }
  if (name === 'leaderboard') {
    const top = Object.entries(store.section('levels', guild.id)).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10);
    return i.reply({ embeds: [new EmbedBuilder().setColor(RED).setTitle(`${guild.name} leaderboard`).setDescription(
      top.length ? top.map(([id, x], n) => `**${n + 1}.** <@${id}> Â· level ${levelOf(x.xp).level} Â· ${x.xp} XP`).join('\n') : 'Nobody has XP yet.',
    )], allowedMentions: { parse: [] } });
  }
  if (name === 'xp') {
    const u = i.options.getUser('member', true);
    const levels = store.section('levels', guild.id);
    const amount = sub === 'reset' ? 0 : i.options.getInteger('amount', true);
    levels[u.id] = { xp: amount, last: 0 };
    store.save();
    const m = await guild.members.fetch(u.id).catch(() => null);
    if (m) await applyLevelRoles(m, levelOf(amount).level);
    modLog(guild, new EmbedBuilder().setColor(GREY).setTitle('XP changed').setDescription(`<@${u.id}> set to ${amount} XP by <@${i.user.id}>`).setTimestamp());
    return i.reply({ content: `${u} now has ${amount} XP (level ${levelOf(amount).level}).`, ...EPHEMERAL, allowedMentions: { parse: [] } });
  }

  // ----- moderation -----
  const reason = i.options.getString('reason') ?? 'No reason given';
  const modAction = async (title, color, target, extra = []) => {
    modLog(guild, new EmbedBuilder().setColor(color).setTitle(title).addFields(
      { name: 'Member', value: `<@${target.id}> (${target.tag ?? target.user?.tag ?? target.id})`, inline: true },
      { name: 'By', value: `<@${i.user.id}>`, inline: true },
      ...extra,
      { name: 'Reason', value: cut(reason) },
    ).setTimestamp());
  };
  // Finds the member and checks the moderator outranks them.
  const targetMember = async (u) => {
    const m = await guild.members.fetch(u.id).catch(() => null);
    if (!m) return [null, `${u} isn't in this server.`];
    if (m.id === i.user.id) return [null, 'You can\'t do that to yourself.'];
    if (m.id === me.id) return [null, 'Nice try.'];
    if (!outranks(i.member, m)) return [null, `${u}'s top role is the same as or above yours.`];
    return [m, null];
  };

  if (name === 'warn') {
    const u = i.options.getUser('member', true);
    const [m, err] = await targetMember(u);
    if (err) return i.reply({ content: err, ...EPHEMERAL });
    const count = addWarning(guild.id, u.id, i.user.tag, reason);
    await u.send(`You were warned in **${guild.name}**: ${reason}`).catch(() => {});
    await modAction(`Warning #${count}`, 0xf0b232, m);
    return i.reply({ content: `Warned ${u} (warning #${count}).`, ...EPHEMERAL });
  }
  if (name === 'warnings') {
    const u = i.options.getUser('member', true);
    const list = store.section('warnings', guild.id)[u.id] ?? [];
    return i.reply({ ...EPHEMERAL, embeds: [new EmbedBuilder().setColor(0xf0b232).setTitle(`Warnings for ${u.tag}`).setDescription(
      list.length ? list.slice(-15).map((w, n) => `**${n + 1}.** ${stamp(w.at, 'd')} by ${w.by}: ${w.reason}`).join('\n') : 'No warnings.',
    )] });
  }
  if (name === 'clearwarnings') {
    const u = i.options.getUser('member', true);
    delete store.section('warnings', guild.id)[u.id];
    store.save();
    await modAction('Warnings cleared', 0x3ba55d, u);
    return i.reply({ content: `Cleared ${u}'s warnings.`, ...EPHEMERAL });
  }
  if (name === 'timeout') {
    const u = i.options.getUser('member', true);
    const ms = duration(i.options.getString('length', true));
    if (!ms || ms > 28 * 864e5) return i.reply({ content: 'Give a length like 10m, 2h or 3d (up to 28d).', ...EPHEMERAL });
    const [m, err] = await targetMember(u);
    if (err) return i.reply({ content: err, ...EPHEMERAL });
    if (!m.moderatable) return i.reply({ content: 'My role isn\'t high enough to time them out.', ...EPHEMERAL });
    await m.timeout(ms, `${reason} (by ${i.user.tag})`);
    await modAction('Timed out', 0xf0b232, m, [{ name: 'Until', value: stamp(Date.now() + ms, 'f'), inline: true }]);
    return i.reply({ content: `Timed out ${u} until ${stamp(Date.now() + ms, 'f')}.`, ...EPHEMERAL });
  }
  if (name === 'untimeout') {
    const u = i.options.getUser('member', true);
    const [m, err] = await targetMember(u);
    if (err) return i.reply({ content: err, ...EPHEMERAL });
    await m.timeout(null, `Timeout ended by ${i.user.tag}`);
    await modAction('Timeout ended', 0x3ba55d, m);
    return i.reply({ content: `Ended ${u}'s timeout.`, ...EPHEMERAL });
  }
  if (name === 'kick') {
    const u = i.options.getUser('member', true);
    const [m, err] = await targetMember(u);
    if (err) return i.reply({ content: err, ...EPHEMERAL });
    if (!m.kickable) return i.reply({ content: 'My role isn\'t high enough to kick them.', ...EPHEMERAL });
    await u.send(`You were kicked from **${guild.name}**: ${reason}`).catch(() => {});
    await m.kick(`${reason} (by ${i.user.tag})`);
    await modAction('Kicked', RED, u);
    return i.reply({ content: `Kicked ${u.tag}.`, ...EPHEMERAL });
  }
  if (name === 'ban') {
    const u = i.options.getUser('member', true);
    const m = await guild.members.fetch(u.id).catch(() => null);
    if (m) {
      const [, err] = await targetMember(u);
      if (err) return i.reply({ content: err, ...EPHEMERAL });
      if (!m.bannable) return i.reply({ content: 'My role isn\'t high enough to ban them.', ...EPHEMERAL });
      await u.send(`You were banned from **${guild.name}**: ${reason}`).catch(() => {});
    }
    await guild.members.ban(u.id, { reason: `${reason} (by ${i.user.tag})`, deleteMessageSeconds: (i.options.getInteger('delete_days') ?? 0) * 86400 });
    await modAction('Banned', RED, u);
    return i.reply({ content: `Banned ${u.tag}.`, ...EPHEMERAL });
  }
  if (name === 'unban') {
    const id = i.options.getString('user_id', true).trim();
    if (!/^\d{15,22}$/.test(id)) return i.reply({ content: 'That isn\'t a Discord user ID.', ...EPHEMERAL });
    const ok = await guild.members.unban(id, `${reason} (by ${i.user.tag})`).then(() => true).catch(() => false);
    if (!ok) return i.reply({ content: 'They aren\'t banned here.', ...EPHEMERAL });
    await modAction('Unbanned', 0x3ba55d, { id, tag: id });
    return i.reply({ content: `Unbanned <@${id}>.`, ...EPHEMERAL, allowedMentions: { parse: [] } });
  }
  if (name === 'purge') {
    const count = i.options.getInteger('count', true);
    const from = i.options.getUser('from');
    await i.deferReply(EPHEMERAL);
    let msgs = await i.channel.messages.fetch({ limit: 100 });
    if (from) msgs = msgs.filter((x) => x.author.id === from.id);
    const deleted = await i.channel.bulkDelete([...msgs.values()].slice(0, count), true);
    modLog(guild, new EmbedBuilder().setColor(GREY).setTitle('Messages purged').setDescription(`${deleted.size} in <#${i.channelId}> by <@${i.user.id}>${from ? ` (from <@${from.id}>)` : ''}`).setTimestamp());
    return i.editReply(`Deleted ${deleted.size} message${deleted.size === 1 ? '' : 's'}.${deleted.size < count ? ' (Discord won\'t bulk delete messages over 14 days old.)' : ''}`);
  }
  if (name === 'slowmode') {
    const text = i.options.getString('length', true);
    const ms = text.toLowerCase() === 'off' ? 0 : duration(text);
    if (ms === null || ms > 6 * 36e5) return i.reply({ content: 'Give a length like 5s, 1m or 1h (up to 6h), or off.', ...EPHEMERAL });
    await i.channel.setRateLimitPerUser(Math.round(ms / 1000), `By ${i.user.tag}`);
    return i.reply(ms ? `ðŸ¢ Slowmode is now ${text}.` : 'Slowmode is off.');
  }
  if (name === 'lock' || name === 'unlock') {
    if (!i.channel.permissionOverwrites) return i.reply({ content: 'This channel can\'t be locked.', ...EPHEMERAL });
    await i.channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: name === 'lock' ? false : null }, { reason: `${name} by ${i.user.tag}` });
    modLog(guild, new EmbedBuilder().setColor(name === 'lock' ? RED : 0x3ba55d).setTitle(name === 'lock' ? 'Channel locked' : 'Channel unlocked').setDescription(`<#${i.channelId}> by <@${i.user.id}>${name === 'lock' ? `\n${reason}` : ''}`).setTimestamp());
    return i.reply(name === 'lock' ? `ðŸ”’ Channel locked. ${reason === 'No reason given' ? '' : reason}` : 'ðŸ”“ Channel unlocked.');
  }
  if (name === 'nick') {
    const u = i.options.getUser('member', true);
    const [m, err] = await targetMember(u);
    if (err) return i.reply({ content: err, ...EPHEMERAL });
    if (!m.manageable) return i.reply({ content: 'My role isn\'t high enough to change their nickname.', ...EPHEMERAL });
    const nick = i.options.getString('nickname');
    await m.setNickname(nick || null, `By ${i.user.tag}`);
    return i.reply({ content: nick ? `${u} is now **${nick}**.` : `Reset ${u}'s nickname.`, ...EPHEMERAL });
  }

  // ----- community -----
  if (name === 'announce') {
    const ch = i.options.getChannel('channel', true);
    const ping = i.options.getRole('ping');
    const image = i.options.getString('image');
    if (!ch.permissionsFor(i.member).has(P.SendMessages)) return i.reply({ content: 'You can\'t post in that channel yourself.', ...EPHEMERAL });
    if (image && !/^https:\/\/\S+$/.test(image)) return i.reply({ content: 'The image has to be an https link.', ...EPHEMERAL });
    const e = new EmbedBuilder().setColor(RED).setDescription(i.options.getString('message', true).replaceAll('\\n', '\n'))
      .setFooter({ text: `Posted by ${i.member.displayName}` }).setTimestamp();
    const title = i.options.getString('title');
    if (title) e.setTitle(title);
    if (image) e.setImage(image);
    const pingText = ping ? (ping.id === guild.id ? '@everyone' : `<@&${ping.id}>`) : undefined;
    await ch.send({ content: pingText, embeds: [e], allowedMentions: ping ? (ping.id === guild.id ? { parse: ['everyone'] } : { roles: [ping.id] }) : { parse: [] } });
    return i.reply({ content: `Posted in <#${ch.id}>.`, ...EPHEMERAL });
  }
  if (name === 'embed') {
    const file = i.options.getAttachment('file', true);
    const ch = i.options.getChannel('channel') ?? i.channel;
    const editId = i.options.getString('edit')?.trim();
    if (!ch.permissionsFor(i.member).has(P.SendMessages)) return i.reply({ content: 'You can\'t post in that channel yourself.', ...EPHEMERAL });
    if (!/\.json$/i.test(file.name) || file.size > 100_000) return i.reply({ content: 'Upload a .json file under 100 KB.', ...EPHEMERAL });
    await i.deferReply(EPHEMERAL);
    let json;
    try {
      json = await (await fetch(file.url, { signal: AbortSignal.timeout(10000) })).json();
    } catch {
      return i.editReply('That file isn\'t valid JSON. Check it at a JSON checker, or export it again from Discohook.');
    }
    const built = buildMessage(json);
    if (built.error) return i.editReply(built.error);
    // Pings only work if you're allowed to ping: @everyone and roles need Mention Everyone.
    const canPingAll = ch.permissionsFor(i.member).has(P.MentionEveryone);
    const payload = { ...built.message, allowedMentions: { parse: canPingAll ? ['users', 'roles', 'everyone'] : ['users'] } };
    try {
      if (editId) {
        const old = await ch.messages.fetch(editId).catch(() => null);
        if (!old || old.author.id !== me.id) return i.editReply('No bot message with that ID in that channel.');
        await old.edit({ content: payload.content ?? null, embeds: payload.embeds });
        modLog(guild, new EmbedBuilder().setColor(GREY).setTitle('Embed edited').setDescription(`[Message](${old.url}) in <#${ch.id}> by <@${i.user.id}>`).setTimestamp());
        return i.editReply(`Updated [the message](${old.url}).`);
      }
      const msg = await ch.send(payload);
      modLog(guild, new EmbedBuilder().setColor(GREY).setTitle('Embed posted').setDescription(`[Message](${msg.url}) in <#${ch.id}> by <@${i.user.id}>`).setTimestamp());
      return i.editReply(`Posted in <#${ch.id}>. Message ID ${msg.id} (use it with \`edit\` to change it later).`);
    } catch (e) {
      return i.editReply(`Discord didn't accept it: ${e.message}`);
    }
  }
  if (name === 'poll') {
    const answers = i.options.getString('options', true).split(';').map((x) => x.trim()).filter(Boolean).slice(0, 10);
    if (answers.length < 2) return i.reply({ content: 'Give at least two answers split by ;', ...EPHEMERAL });
    if (answers.some((a) => a.length > 55)) return i.reply({ content: 'Each answer can be up to 55 characters.', ...EPHEMERAL });
    return i.reply({ poll: {
      question: { text: i.options.getString('question', true) },
      answers: answers.map((text) => ({ text })),
      duration: i.options.getInteger('hours') ?? 24,
      allowMultiselect: i.options.getBoolean('multiple') ?? false,
    } });
  }
  if (name === 'suggest') {
    const ch = channel(guild, settings(guild.id).suggestionsChannel) ?? i.channel;
    const msg = await ch.send({ embeds: [new EmbedBuilder().setColor(0x5865f2).setAuthor({ name: i.member.displayName, iconURL: i.user.displayAvatarURL() })
      .setTitle('Suggestion').setDescription(i.options.getString('idea', true)).setTimestamp()], allowedMentions: { parse: [] } });
    await msg.react('ðŸ‘').catch(() => {});
    await msg.react('ðŸ‘Ž').catch(() => {});
    if (msg.startThread) await msg.startThread({ name: 'Discussion', autoArchiveDuration: 10080 }).catch(() => {});
    return i.reply({ content: `Thanks! Your suggestion is in <#${ch.id}>.`, ...EPHEMERAL });
  }
  if (name === 'remind') {
    const ms = duration(i.options.getString('in', true));
    if (!ms || ms > 365 * 864e5) return i.reply({ content: 'Give a time like 30m, 2h or 3d (up to a year).', ...EPHEMERAL });
    const reminders = store.list('reminders');
    if (reminders.filter((r) => r.user === i.user.id).length >= 25) return i.reply({ content: 'You have 25 reminders already.', ...EPHEMERAL });
    reminders.push({ user: i.user.id, channel: i.channelId, at: Date.now() + ms, text: i.options.getString('about', true) });
    store.save();
    return i.reply({ content: `â° I'll remind you ${stamp(Date.now() + ms)}.`, ...EPHEMERAL });
  }
  if (name === 'giveaway') {
    const all = store.list('giveaways');
    if (sub === 'start') {
      const ms = duration(i.options.getString('length', true));
      if (!ms || ms > 60 * 864e5) return i.reply({ content: 'Give a length like 1h or 3d (up to 60d).', ...EPHEMERAL });
      const g = { guild: guild.id, channel: i.channelId, prize: i.options.getString('prize', true), winners: i.options.getInteger('winners') ?? 1, ends: Date.now() + ms, entrants: [], host: i.user.id, ended: false, picked: [] };
      const msg = await i.channel.send({ embeds: [giveawayEmbed(g)], components: [giveawayRow(false)] });
      g.id = msg.id;
      all.push(g);
      // Keep the list small: drop giveaways that ended more than 30 days ago.
      for (const old of all.filter((x) => x.ended && x.ends < Date.now() - 30 * 864e5)) all.splice(all.indexOf(old), 1);
      store.save();
      return i.reply({ content: `Giveaway started. Message ID ${msg.id} (for /giveaway end or reroll).`, ...EPHEMERAL });
    }
    const g = all.find((x) => x.id === i.options.getString('message_id', true).trim() && x.guild === guild.id);
    if (!g) return i.reply({ content: 'No giveaway with that message ID here.', ...EPHEMERAL });
    if (sub === 'end' && g.ended) return i.reply({ content: 'That giveaway has already ended. Use reroll to pick again.', ...EPHEMERAL });
    if (sub === 'reroll' && !g.ended) return i.reply({ content: 'That giveaway is still running.', ...EPHEMERAL });
    await i.deferReply(EPHEMERAL);
    if (sub === 'end') g.ends = Date.now();
    await endGiveaway(g, sub === 'reroll');
    return i.editReply('Done.');
  }
  if (name === 'tag') {
    const tags = store.section('tags', guild.id);
    const tagName = (i.options.getString('name') ?? '').toLowerCase().trim();
    if (sub === 'list') return i.reply({ content: Object.keys(tags).length ? `Tags: ${Object.keys(tags).sort().map((t) => `\`${t}\``).join(' ')}` : 'No tags yet.', ...EPHEMERAL });
    if (sub === 'show') {
      if (!tags[tagName]) return i.reply({ content: 'No tag with that name.', ...EPHEMERAL });
      return i.reply({ content: tags[tagName].content, allowedMentions: { parse: [] } });
    }
    if (sub === 'add') {
      if (!/^[\w-]{1,32}$/.test(tagName)) return i.reply({ content: 'Tag names can use letters, numbers, - and _.', ...EPHEMERAL });
      tags[tagName] = { content: i.options.getString('content', true).replaceAll('\\n', '\n'), by: i.user.id };
      store.save();
      return i.reply({ content: `Saved tag \`${tagName}\`.`, ...EPHEMERAL });
    }
    if (sub === 'remove') {
      if (!tags[tagName]) return i.reply({ content: 'No tag with that name.', ...EPHEMERAL });
      delete tags[tagName];
      store.save();
      return i.reply({ content: `Deleted tag \`${tagName}\`.`, ...EPHEMERAL });
    }
  }
  if (name === 'rolemenu') {
    const roles = ['role1', 'role2', 'role3', 'role4', 'role5'].map((k) => i.options.getRole(k)).filter(Boolean);
    const unique = [...new Map(roles.map((r) => [r.id, guild.roles.cache.get(r.id)])).values()].filter(Boolean);
    const problems = unique.map((r) => menuRoleProblem(r, me, i.member)).filter(Boolean);
    if (problems.length) return i.reply({ content: `Can't make that menu:\nâ€¢ ${problems.join('\nâ€¢ ')}`, ...EPHEMERAL });
    await i.channel.send({
      embeds: [new EmbedBuilder().setColor(RED).setTitle(i.options.getString('title', true)).setDescription(i.options.getString('description') ?? 'Click a button to get or remove a role.')],
      components: [new ActionRowBuilder().addComponents(unique.map((r) => new ButtonBuilder().setCustomId(`role:${r.id}`).setLabel(r.name.slice(0, 80)).setStyle(ButtonStyle.Secondary)))],
    });
    return i.reply({ content: 'Role menu posted.', ...EPHEMERAL });
  }
  if (name === 'ticketpanel') {
    if (![ChannelType.GuildText].includes(i.channel.type)) return i.reply({ content: 'Use this in a normal text channel.', ...EPHEMERAL });
    await i.channel.send({
      embeds: [new EmbedBuilder().setColor(RED).setTitle(i.options.getString('title') ?? 'Need help?').setDescription(i.options.getString('description') ?? 'Press the button to open a private ticket with staff.')],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:open').setLabel('Open a ticket').setEmoji('ðŸŽ«').setStyle(ButtonStyle.Primary))],
    });
    return i.reply({ content: `Ticket panel posted. Tickets open as private threads here; staff are ${staffRole(guild) ? `<@&${staffRole(guild).id}>` : 'anyone with Manage Threads'} (change with /setup tickets).`, ...EPHEMERAL, allowedMentions: { parse: [] } });
  }

  // ----- settings -----
  if (name === 'setup') {
    const ch = i.options.getChannel('channel');
    const say = (text) => {
      modLog(guild, new EmbedBuilder().setColor(GREY).setTitle('Settings changed').setDescription(`/setup ${sub} by <@${i.user.id}>: ${text}`).setTimestamp());
      return i.reply({ content: text, ...EPHEMERAL, allowedMentions: { parse: [] } });
    };
    const s = settings(guild.id);
    if (sub === 'show') {
      const c = (v) => (channel(guild, v) ? `<#${channel(guild, v).id}>` : 'off');
      const r = (id) => (id && guild.roles.cache.get(id) ? `<@&${id}>` : 'off');
      return i.reply({ ...EPHEMERAL, allowedMentions: { parse: [] }, embeds: [new EmbedBuilder().setColor(RED).setTitle('Server tool settings').addFields(
        { name: 'Server log', value: c(s.logChannel), inline: true },
        { name: 'Mod log', value: c(s.modLogChannel), inline: true },
        { name: 'Suggestions', value: c(s.suggestionsChannel), inline: true },
        { name: 'Welcome', value: `${c(s.welcome.channel)}\n${cut(s.welcome.message, 300)}` },
        { name: 'Leave', value: `${c(s.leave.channel)}\n${cut(s.leave.message, 300)}` },
        { name: 'Auto-role', value: r(s.autoRole), inline: true },
        { name: 'Ticket staff', value: staffRole(guild) ? `<@&${staffRole(guild).id}>` : 'Manage Threads', inline: true },
        { name: 'Levels', value: s.levels.enabled ? `on, ${s.levels.channel ? c(s.levels.channel) : 'announced where they happen'}` : 'off', inline: true },
        { name: 'Level roles', value: Object.entries(s.levelRoles).map(([l, id]) => `${l}: ${r(id)}`).join('\n') || 'none' },
        { name: 'AutoMod', value: `Invites: ${s.automod.invites ? 'blocked' : 'allowed'} Â· Flood: ${s.automod.spam ? 'on' : 'off'} Â· Max mentions: ${s.automod.maxMentions || 'no limit'} Â· Blocked words: ${s.automod.words.length}` },
      )] });
    }
    if (sub === 'logs') { setSetting(guild.id, 'logChannel', ch?.id ?? ''); return say(ch ? `Server log goes to <#${ch.id}>.` : 'Server log is off.'); }
    if (sub === 'modlog') { setSetting(guild.id, 'modLogChannel', ch?.id ?? ''); return say(ch ? `Mod log goes to <#${ch.id}>.` : 'Mod log is off.'); }
    if (sub === 'suggestions') { setSetting(guild.id, 'suggestionsChannel', ch.id); return say(`Suggestions go to <#${ch.id}>.`); }
    if (sub === 'welcome' || sub === 'leave') {
      const message = i.options.getString('message') ?? s[sub].message;
      setSetting(guild.id, sub, { channel: ch?.id ?? null, message });
      return say(ch ? `${sub === 'welcome' ? 'Welcome' : 'Leave'} messages go to <#${ch.id}>: ${message}` : `${sub === 'welcome' ? 'Welcome' : 'Leave'} messages are off.`);
    }
    if (sub === 'autorole') {
      const role = i.options.getRole('role');
      if (role) {
        const problem = menuRoleProblem(guild.roles.cache.get(role.id), me, i.member);
        if (problem) return i.reply({ content: `Can't use that as the auto-role: ${problem}`, ...EPHEMERAL });
      }
      setSetting(guild.id, 'autoRole', role?.id ?? null);
      return say(role ? `Everyone who joins gets <@&${role.id}>.` : 'Auto-role is off.');
    }
    if (sub === 'levels') {
      setSetting(guild.id, 'levels', { enabled: i.options.getBoolean('on', true), channel: ch?.id ?? null });
      return say(i.options.getBoolean('on', true) ? `Levels are on. Level-ups ${ch ? `go to <#${ch.id}>` : 'are announced where they happen'}.` : 'Levels are off.');
    }
    if (sub === 'levelrole') {
      const level = i.options.getInteger('level', true);
      const role = i.options.getRole('role');
      const lr = { ...s.levelRoles };
      if (role) {
        const problem = menuRoleProblem(guild.roles.cache.get(role.id), me, i.member);
        if (problem) return i.reply({ content: `Can't use that as a level role: ${problem}`, ...EPHEMERAL });
        lr[level] = role.id;
      } else delete lr[level];
      setSetting(guild.id, 'levelRoles', lr);
      return say(role ? `Level ${level} gives <@&${role.id}>.` : `Level ${level} no longer gives a role.`);
    }
    if (sub === 'automod') {
      const a = { ...s.automod };
      const inv = i.options.getBoolean('invites');
      const spam = i.options.getBoolean('spam');
      const mentions = i.options.getInteger('max_mentions');
      const words = i.options.getString('words');
      if (inv !== null) a.invites = inv;
      if (spam !== null) a.spam = spam;
      if (mentions !== null) a.maxMentions = mentions;
      if (words !== null) a.words = words.trim().toLowerCase() === 'none' ? [] : words.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean).slice(0, 100);
      setSetting(guild.id, 'automod', a);
      return say(`AutoMod: invites ${a.invites ? 'blocked' : 'allowed'}, flood protection ${a.spam ? 'on' : 'off'}, max mentions ${a.maxMentions || 'no limit'}, ${a.words.length} blocked words.`);
    }
    if (sub === 'tickets') {
      const role = i.options.getRole('staff', true);
      setSetting(guild.id, 'ticketStaffRole', role.id);
      return say(`Tickets ping <@&${role.id}>.`);
    }
  }
  return false;
}

// Returns true if this interaction belonged to the server tools.
async function handle(interaction) {
  if (!interaction.guild) return false;
  if (interaction.isButton() && /^(role:|gw:|ticket:)/.test(interaction.customId)) {
    await handleButton(interaction);
    return true;
  }
  if (interaction.isAutocomplete() && interaction.commandName === 'tag') {
    const typed = interaction.options.getFocused().toLowerCase();
    await interaction.respond(Object.keys(store.section('tags', interaction.guild.id)).filter((t) => t.includes(typed)).sort().slice(0, 25).map((t) => ({ name: t, value: t })));
    return true;
  }
  if (interaction.isChatInputCommand() && NAMES.has(interaction.commandName)) {
    await handleCommand(interaction);
    return true;
  }
  return false;
}

module.exports = { commands, setup, handle, buildMessage, duration, levelOf, menuRoleProblem, outranks, settings };
