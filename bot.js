// RS32 Bot: one bot for both RS32 Discord servers.
//
// Recruiting server (RECRUIT_GUILD_ID):
//  - tags every new post in #applications "Pending" and pings @Recruiter
//  - gives new members the Applicant role
//  - /interview, /accept, /decline for recruiters
// Main server (MAIN_GUILD_ID):
//  - gives the Recruit role to people who were accepted in the recruiting server when they join
//  - /op: operation sign-ups with Attending / Maybe / Can't make it buttons
//  - /loa: leave of absence notices
//  - /promote: changes rank roles and announces it
// Both servers: /about, /units, /ranks, /command, /template, /portal, plus the server tools in features.js
//
// Role and channel names are in config.js.

const {
  Client,
  GatewayIntentBits,
  Events,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const config = require('./config');
const info = require('./info');
const portal = require('./portal');
const features = require('./features');

const { DISCORD_TOKEN, RECRUIT_GUILD_ID, MAIN_GUILD_ID, MAIN_INVITE } = process.env;
if (!DISCORD_TOKEN || (!RECRUIT_GUILD_ID && !MAIN_GUILD_ID)) {
  console.error('Missing DISCORD_TOKEN or the server IDs. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const R = config.recruiting;
const M = config.main;
const STATUS_TAGS = Object.values(R.tags);
const EPHEMERAL = { flags: MessageFlags.Ephemeral };

const TEMPLATE = [
  '```',
  'Name / callsign:',
  'Age:',
  'Time zone:',
  'Unit you want (Red Sabers, Sky Reapers, AWACS, Ground forces, not sure):',
  'Roleplay or milsim experience:',
  'When you can play:',
  'Why RS32:',
  '```',
].join('\n');

// ---------- commands ----------

const shared = [
  new SlashCommandBuilder().setName('about').setDescription('What RS32 is'),
  new SlashCommandBuilder().setName('units').setDescription('The RS32 units'),
  new SlashCommandBuilder().setName('ranks').setDescription('The RS32 rank structure'),
  new SlashCommandBuilder().setName('command').setDescription('Squadron command'),
  new SlashCommandBuilder().setName('template').setDescription('Show the RS32 application template'),
  new SlashCommandBuilder().setName('portal').setDescription('Your Aegis Portal access level'),
];

const recruitingCommands = [
  new SlashCommandBuilder()
    .setName('interview')
    .setDescription('Book an interview with an applicant')
    .addUserOption((o) => o.setName('applicant').setDescription('Who you are interviewing').setRequired(true))
    .addStringOption((o) => o.setName('when').setDescription('Date and time, e.g. "Sat 8 PM EST"').setRequired(true))
    .addStringOption((o) =>
      o
        .setName('room')
        .setDescription('Voice room')
        .addChoices({ name: 'Interview Room 1', value: 'Interview Room 1' }, { name: 'Interview Room 2', value: 'Interview Room 2' }),
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('accept')
    .setDescription('Accept an applicant into RS32')
    .addUserOption((o) => o.setName('applicant').setDescription('Who passed').setRequired(true))
    .addStringOption((o) => o.setName('note').setDescription('Optional note for the log'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('decline')
    .setDescription('Decline an application')
    .addUserOption((o) => o.setName('applicant').setDescription('Whose application').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Sent to the applicant and logged'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
];

const mainCommands = [
  new SlashCommandBuilder()
    .setName('op')
    .setDescription('Post an operation with sign-up buttons')
    .addStringOption((o) => o.setName('name').setDescription('Operation name, e.g. "Operation Red Dawn"').setRequired(true))
    .addStringOption((o) => o.setName('when').setDescription('Date and time, e.g. "Sat 8 PM EST"').setRequired(true))
    .addStringOption((o) => o.setName('ao').setDescription('Area of operations').addChoices(
      { name: 'San Andreas', value: 'AO San Andreas' },
      { name: 'Roxwood', value: 'AO Roxwood' },
      { name: 'Cayo Perico', value: 'AO Cayo' },
    ))
    .addStringOption((o) => o.setName('brief').setDescription('Short brief: objective, units, where to meet'))
    .addRoleOption((o) => o.setName('ping').setDescription('Role to ping'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents),
  new SlashCommandBuilder()
    .setName('loa')
    .setDescription('Post a leave of absence')
    .addStringOption((o) => o.setName('from').setDescription('First day away, e.g. "Dec 20"').setRequired(true))
    .addStringOption((o) => o.setName('until').setDescription('Back on, e.g. "Jan 3"').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Optional')),
  new SlashCommandBuilder()
    .setName('promote')
    .setDescription('Promote (or change the rank of) a member')
    .addUserOption((o) => o.setName('member').setDescription('Who').setRequired(true))
    .addStringOption((o) => o.setName('rank').setDescription('New rank').setRequired(true).setAutocomplete(true))
    .addStringOption((o) => o.setName('reason').setDescription('What they earned it for'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('roster')
    .setDescription('Look someone up on the RS32 roster (Aegis Portal)')
    .addStringOption((o) => o.setName('name').setDescription('Name or part of it'))
    .addUserOption((o) => o.setName('member').setDescription('Or pick the Discord member')),
  new SlashCommandBuilder().setName('calendar').setDescription('Upcoming meetings on the leadership calendar (Aegis Portal)'),
];

// ---------- helpers ----------

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // automod and message logs (switch on in the Developer Portal)
    GatewayIntentBits.GuildModeration, // ban logs
    GatewayIntentBits.GuildVoiceStates, // voice logs
  ],
});

const byName = (collection, name, type) =>
  name ? collection.cache.find((x) => x.name === name && (type === undefined || x.type === type)) : undefined;
const textChannel = (guild, name) => byName(guild.channels, name, ChannelType.GuildText);
const rRole = (guild, key) => byName(guild.roles, R.roles[key]);
const forum = (guild) => byName(guild.channels, R.channels.applications, ChannelType.GuildForum);
const tagId = (f, name) => f.availableTags.find((t) => t.name === name)?.id;

async function setStatus(thread, f, statusName) {
  const id = tagId(f, statusName);
  if (!id) return;
  const statusIds = STATUS_TAGS.map((n) => tagId(f, n)).filter(Boolean);
  const keep = thread.appliedTags.filter((t) => !statusIds.includes(t));
  await thread.setAppliedTags([...keep, id].slice(0, 5));
}

async function findApplication(f, userId) {
  const active = await f.threads.fetchActive();
  let posts = [...active.threads.values()].filter((t) => t.parentId === f.id && t.ownerId === userId);
  if (!posts.length) {
    const archived = await f.threads.fetchArchived({ type: 'public', limit: 100 });
    posts = [...archived.threads.values()].filter((t) => t.ownerId === userId);
  }
  return posts.sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
}

function isRecruiter(member) {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  return [R.roles.recruiter, R.roles.staff].some((n) => member.roles.cache.some((r) => r.name === n));
}

async function dm(user, content) {
  try {
    await user.send(content);
    return true;
  } catch {
    return false;
  }
}

async function postLog(guild, embed) {
  const ch = textChannel(guild, R.channels.log);
  if (ch) await ch.send({ embeds: [embed] }).catch(() => {});
}

function warnMissing(guild, list) {
  const missing = list.filter(([, found]) => !found).map(([label]) => label);
  if (missing.length) console.warn(`[${guild.name}] not found (check config.js): ${missing.join(', ')}`);
}

// ---------- startup ----------

client.once(Events.ClientReady, async (c) => {
  if (RECRUIT_GUILD_ID) {
    const g = await c.guilds.fetch(RECRUIT_GUILD_ID).catch(() => null);
    if (!g) console.warn('The bot is not in the recruiting server yet (RECRUIT_GUILD_ID).');
    else {
      await g.roles.fetch();
      await g.channels.fetch();
      await g.commands.set([...shared, ...recruitingCommands, ...features.commands].map((x) => x.toJSON()));
      warnMissing(g, [
        ...Object.values(R.roles).map((n) => [`role "${n}"`, byName(g.roles, n)]),
        [`forum "#${R.channels.applications}"`, forum(g)],
        [`channel "#${R.channels.log}"`, textChannel(g, R.channels.log)],
      ]);
      console.log(`Recruiting server ready: ${g.name}`);
    }
  }
  if (MAIN_GUILD_ID) {
    const g = await c.guilds.fetch(MAIN_GUILD_ID).catch(() => null);
    if (!g) console.warn('The bot is not in the main RS32 server yet (MAIN_GUILD_ID).');
    else {
      await g.roles.fetch();
      await g.channels.fetch();
      await g.commands.set([...shared, ...mainCommands, ...features.commands].map((x) => x.toJSON()));
      warnMissing(g, [
        [`role "${M.recruitRole}"`, byName(g.roles, M.recruitRole)],
        ...Object.values(M.channels).map((n) => [`channel "#${n}"`, textChannel(g, n)]),
      ]);
      const ranks = M.rankRoles.filter((n) => byName(g.roles, n));
      console.log(`Main server ready: ${g.name} (${ranks.length} of ${M.rankRoles.length} rank roles found)`);
    }
  }
  if (!portal.enabled()) {
    console.warn('Not connected to the Aegis Portal (PORTAL_URL / PORTAL_SECRET). Only the public commands will work.');
  } else {
    const test = await portal.whoami(c.user.id);
    console.log(test.ok ? `Connected to the Aegis Portal at ${process.env.PORTAL_URL}.` : `Aegis Portal problem: ${test.error}`);
  }
  console.log(`RS32 Bot is online as ${c.user.tag}.`);
});

// ---------- members joining ----------

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.user.bot) return;

  if (member.guild.id === RECRUIT_GUILD_ID) {
    const applicant = rRole(member.guild, 'applicant');
    if (applicant && !member.roles.cache.has(applicant.id)) {
      await member.roles.add(applicant, 'New member').catch((e) => console.warn('Could not add Applicant:', e.message));
    }
  }

  // Accepted recruits joining the main server get the Recruit role.
  if (member.guild.id === MAIN_GUILD_ID && RECRUIT_GUILD_ID) {
    const rg = client.guilds.cache.get(RECRUIT_GUILD_ID);
    const rm = rg && (await rg.members.fetch(member.id).catch(() => null));
    const accepted = rg && rRole(rg, 'accepted');
    if (rm && accepted && rm.roles.cache.has(accepted.id)) {
      const recruit = byName(member.guild.roles, M.recruitRole);
      if (recruit) await member.roles.add(recruit, 'Accepted in the recruiting server').catch((e) => console.warn('Could not add Recruit:', e.message));
      const welcome = textChannel(member.guild, M.channels.welcome);
      if (welcome) {
        await welcome
          .send({ content: `Welcome to RS32, <@${member.id}>! You've joined as a Recruit. Your first step is the SOA, then your checkride.`, allowedMentions: { users: [member.id] } })
          .catch(() => {});
      }
    }
  }
});

// ---------- new application posts ----------

client.on(Events.ThreadCreate, async (thread, newlyCreated) => {
  if (!newlyCreated || thread.guildId !== RECRUIT_GUILD_ID) return;
  const f = forum(thread.guild);
  if (!f || thread.parentId !== f.id) return;

  await new Promise((r) => setTimeout(r, 1500)); // let Discord finish creating the post
  await setStatus(thread, f, R.tags.pending).catch(() => {});
  const recruiter = rRole(thread.guild, 'recruiter');
  await thread
    .send({
      content:
        `Thanks for applying, <@${thread.ownerId}>! ` +
        `${recruiter ? `<@&${recruiter.id}>` : 'A recruiter'} will review your application and reply here to book your interview.`,
      allowedMentions: { users: [thread.ownerId], roles: recruiter ? [recruiter.id] : [] },
    })
    .catch((e) => console.warn('Could not reply to application:', e.message));
});

// ---------- operation sign-ups ----------

const RSVP = [
  { id: 'yes', label: 'Attending', emoji: 'âœ…', style: ButtonStyle.Success },
  { id: 'maybe', label: 'Maybe', emoji: 'â”', style: ButtonStyle.Secondary },
  { id: 'no', label: "Can't make it", emoji: 'âŒ', style: ButtonStyle.Danger },
];

function rsvpRow() {
  return new ActionRowBuilder().addComponents(
    RSVP.map((r) => new ButtonBuilder().setCustomId(`rsvp:${r.id}`).setLabel(r.label).setEmoji(r.emoji).setStyle(r.style)),
  );
}

// The sign-up lists live in the embed itself, so nothing needs to be saved anywhere.
function rsvpFields(lists) {
  return RSVP.map((r) => ({
    name: `${r.emoji} ${r.label} (${lists[r.id].length})`,
    value: lists[r.id].length ? lists[r.id].map((id) => `<@${id}>`).join('\n').slice(0, 1024) : 'â€‹',
    inline: true,
  }));
}

function readLists(embed) {
  const lists = { yes: [], maybe: [], no: [] };
  for (const r of RSVP) {
    const field = embed.fields.find((fl) => fl.name.startsWith(`${r.emoji} ${r.label}`));
    if (field) lists[r.id] = [...field.value.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]);
  }
  return lists;
}

async function handleRsvp(interaction) {
  const choice = interaction.customId.split(':')[1];
  if (!RSVP.some((r) => r.id === choice)) return;
  await interaction.deferUpdate();
  const gate = await allowed(interaction, 'signup', `signed up for "${interaction.message.embeds[0]?.title ?? 'an operation'}"`);
  if (!gate.ok) return interaction.followUp({ content: gate.error, ...EPHEMERAL });
  // Read the message fresh, so two people clicking at once don't overwrite each other.
  const message = await interaction.message.fetch();
  const old = message.embeds[0];
  if (!old) return interaction.followUp({ content: 'This sign-up is broken; ask an officer to post it again.', ...EPHEMERAL });
  const lists = readLists(old);
  for (const k of Object.keys(lists)) lists[k] = lists[k].filter((id) => id !== interaction.user.id);
  lists[choice].push(interaction.user.id);
  const keep = old.fields.filter((fl) => !RSVP.some((r) => fl.name.startsWith(`${r.emoji} ${r.label}`)));
  const embed = EmbedBuilder.from(old).setFields(...keep, ...rsvpFields(lists));
  await interaction.editReply({ embeds: [embed] });
}

// ---------- security: same tiers as the Aegis Portal ----------

// Asks the portal whether this person's portal tier allows the command (see config.security).
async function allowed(interaction, key, what) {
  const tier = Object.hasOwn(config.security, key) ? config.security[key] : 'stratcom'; // unknown = locked down
  if (tier === null) return { ok: true };
  const res = await portal.check(interaction.user.id, tier, `${what} in ${interaction.guild?.name ?? 'Discord'}`);
  return res.ok ? res : { ok: false, error: res.error || 'Not allowed.' };
}

// ---------- slash commands ----------

// Rank suggestions while typing /promote: ranks that have a role in the server come first.
const rankAutocomplete = (guild, typed) =>
  [...M.rankRoles]
    .sort((a, b) => Number(!byName(guild.roles, a)) - Number(!byName(guild.roles, b)))
    .filter((n) => n.toLowerCase().includes(typed.toLowerCase()))
    .slice(0, 25)
    .map((n) => ({ name: n, value: n }));

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith('rsvp:')) return await handleRsvp(interaction);
    if (await features.handle(interaction)) return;
    if (interaction.isAutocomplete() && interaction.commandName === 'promote') {
      return await interaction.respond(rankAutocomplete(interaction.guild, interaction.options.getFocused()));
    }
    if (!interaction.isChatInputCommand() || !interaction.guild) return;

    const { commandName, guild } = interaction;
    const by = interaction.user;

    // ----- public info (both servers) -----
    if (commandName === 'about') return interaction.reply({ embeds: [info.about()] });
    if (commandName === 'units') return interaction.reply({ embeds: [info.units()] });
    if (commandName === 'ranks') return interaction.reply({ embeds: [info.ranks()] });
    if (commandName === 'command') return interaction.reply({ embeds: [info.command()] });
    if (commandName === 'template') {
      return interaction.reply({ content: `Copy this, fill it in, and post it as a new post in #${R.channels.applications}:\n${TEMPLATE}`, ...EPHEMERAL });
    }

    // Everything below asks the Aegis Portal first. Replies are only shown to the person who asked.
    await interaction.deferReply(EPHEMERAL);

    if (commandName === 'portal') {
      const me = await portal.whoami(by.id);
      if (!me.ok) return interaction.editReply(me.error);
      return interaction.editReply(
        me.tier
          ? `You're **${me.label}** on the Aegis Portal (account: ${me.username}). The bot gives you the same access as the portal.`
          : "You don't have an Aegis Portal account, so only the public commands work for you. STRATCOM adds people to the portal.",
      );
    }

    if (['interview', 'accept', 'decline'].includes(commandName) && !isRecruiter(interaction.member)) {
      return interaction.editReply('Only recruiters can use this.');
    }
    const gate = await allowed(interaction, commandName, `/${commandName}`);
    if (!gate.ok) return interaction.editReply(gate.error);

    if (commandName === 'roster') {
      const name = interaction.options.getString('name');
      const target = interaction.options.getUser('member');
      if (!name && !target) return interaction.editReply('Give a name or pick a member.');
      const res = await portal.roster(by.id, target ? { target: target.id } : { name });
      if (!res.ok) return interaction.editReply(res.error);
      if (!res.members.length) return interaction.editReply('Nobody on the RS32 roster matches that.');
      const embeds = res.members.map((m) => {
        const e = new EmbedBuilder()
          .setColor(info.RED)
          .setTitle(`${m.rank ? `${m.rank} ` : ''}${m.name}`)
          .addFields(
            { name: 'Status', value: m.status || 'None', inline: true },
            ...(m.designation ? [{ name: 'Designation', value: m.designation, inline: true }] : []),
            ...(m.timezone ? [{ name: 'Time zone', value: m.timezone, inline: true }] : []),
            ...(m.recruiter ? [{ name: 'Recruiter', value: m.recruiter, inline: true }] : []),
            { name: 'SOA / checkride', value: `${m.soa_done ? 'âœ…' : 'â¬œ'} SOA  ${m.test_done ? 'âœ…' : 'â¬œ'} Checkride`, inline: true },
          );
        // Only in the reply when the portal sent them, i.e. COCOM and up.
        if (m.discord_id) e.addFields({ name: 'Discord', value: `<@${m.discord_id}>`, inline: true });
        if (m.notes) e.addFields({ name: 'Notes', value: m.notes.slice(0, 1024) });
        return e;
      });
      return interaction.editReply({ embeds: embeds.slice(0, 5), allowedMentions: { parse: [] } });
    }

    if (commandName === 'calendar') {
      const res = await portal.calendar(by.id);
      if (!res.ok) return interaction.editReply(res.error);
      if (!res.events.length) return interaction.editReply('Nothing on the leadership calendar.');
      const lines = res.events.map((e) => {
        const t = Math.floor(new Date(e.starts_at).getTime() / 1000);
        return `**${e.title}**: <t:${t}:F> (<t:${t}:R>)${e.place ? ` Â· ${e.place}` : ''} Â· ${e.tier}`;
      });
      return interaction.editReply({ embeds: [new EmbedBuilder().setColor(info.RED).setTitle('Leadership calendar').setDescription(lines.join('\n'))] });
    }

    // ----- main server -----
    if (commandName === 'op') {
      const name = interaction.options.getString('name', true);
      const when = interaction.options.getString('when', true);
      const ao = interaction.options.getString('ao');
      const brief = interaction.options.getString('brief');
      const ping = interaction.options.getRole('ping');
      const embed = new EmbedBuilder()
        .setColor(info.RED)
        .setTitle(name)
        .setDescription(brief || 'Brief to follow.')
        .addFields({ name: 'When', value: when, inline: true }, ...(ao ? [{ name: 'AO', value: ao, inline: true }] : []), { name: 'Posted by', value: `<@${by.id}>`, inline: true })
        .addFields(...rsvpFields({ yes: [], maybe: [], no: [] }));
      const target = textChannel(guild, M.channels.operations) ?? interaction.channel;
      await target.send({
        content: ping ? `<@&${ping.id}>` : undefined,
        allowedMentions: { roles: ping ? [ping.id] : [] },
        embeds: [embed],
        components: [rsvpRow()],
      });
      return interaction.editReply(`Posted **${name}** in <#${target.id}>.`);
    }

    if (commandName === 'loa') {
      const from = interaction.options.getString('from', true);
      const until = interaction.options.getString('until', true);
      const reason = interaction.options.getString('reason');
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('Leave of absence')
        .addFields(
          { name: 'Member', value: `<@${by.id}>`, inline: true },
          { name: 'Away', value: `${from} to ${until}`, inline: true },
          ...(reason ? [{ name: 'Reason', value: reason }] : []),
        )
        .setTimestamp();
      const target = textChannel(guild, M.channels.loa) ?? interaction.channel;
      await target.send({ embeds: [embed] });
      return interaction.editReply(`Your LOA is posted in <#${target.id}>. Enjoy the time off.`);
    }

    if (commandName === 'promote') {
      const user = interaction.options.getUser('member', true);
      const rank = interaction.options.getString('rank', true);
      const reason = interaction.options.getString('reason');
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (!member) return interaction.editReply(`${user} isn't in this server.`);

      const newRole = byName(guild.roles, rank);
      let roleNote = '';
      if (newRole) {
        const others = M.rankRoles.map((n) => byName(guild.roles, n)).filter((r) => r && r.id !== newRole.id && member.roles.cache.has(r.id));
        if (others.length) await member.roles.remove(others, `Rank change by ${by.tag}`);
        await member.roles.add(newRole, `Rank change by ${by.tag}`);
      } else {
        roleNote = ` There's no "${rank}" role in this server, so I only posted the announcement.`;
      }

      const embed = new EmbedBuilder()
        .setColor(0xf0b232)
        .setTitle('Promotion')
        .setDescription(`Congratulations <@${user.id}>, you are now **${rank}**.`)
        .addFields(...(reason ? [{ name: 'For', value: reason }] : []), { name: 'Promoted by', value: `<@${by.id}>` })
        .setTimestamp();
      const target = textChannel(guild, M.channels.promotions) ?? interaction.channel;
      await target.send({ content: `<@${user.id}>`, embeds: [embed], allowedMentions: { users: [user.id] } });
      // Update the rank on the portal roster too (STRATCOM only, checked by the portal).
      const sync = await portal.setRank(by.id, user.id, rank);
      const rosterNote = !sync.ok
        ? ` The portal roster wasn't changed: ${sync.error}`
        : sync.updated.length
          ? ` Portal roster updated (${sync.updated.join(', ')}).`
          : ' They have no entry with this Discord ID on the portal roster, so it wasn\'t changed.';
      return interaction.editReply(`${user} is now ${rank}.${roleNote}${rosterNote}`);
    }

    // ----- recruiting server -----
    if (['interview', 'accept', 'decline'].includes(commandName)) {
      const user = interaction.options.getUser('applicant', true);
      const member = await guild.members.fetch(user.id).catch(() => null);
      const f = forum(guild);
      const post = f ? await findApplication(f, user.id) : null;

      if (commandName === 'interview') {
        const when = interaction.options.getString('when', true);
        const room = interaction.options.getString('room') ?? 'Interview Room 1';
        if (post) {
          await setStatus(post, f, R.tags.booked);
          await post.send(`Interview booked with <@${by.id}>: **${when}** in ðŸ”Š ${room}.`);
        }
        const dmd = await dm(user, `Your RS32 interview is booked for **${when}** in ${room} on the RS32 Recruiting server. See you there!`);
        await postLog(guild, new EmbedBuilder().setColor(0xf0b232).setTitle('Interview booked').addFields(
          { name: 'Applicant', value: `<@${user.id}>`, inline: true },
          { name: 'Recruiter', value: `<@${by.id}>`, inline: true },
          { name: 'When', value: `${when} Â· ${room}` },
        ).setTimestamp());
        return interaction.editReply(
          `Booked ${user} for ${when} in ${room}.` + (post ? '' : ' (No application post found to tag.)') + (dmd ? '' : ' Their DMs are closed, so tell them in their post.'),
        );
      }

      if (commandName === 'accept') {
        const note = interaction.options.getString('note');
        if (!member) return interaction.editReply(`${user} isn't in the server.`);
        const accepted = rRole(guild, 'accepted');
        if (accepted) await member.roles.add(accepted, `Accepted by ${by.tag}`);
        if (post) {
          await setStatus(post, f, R.tags.accepted);
          await post.send(`âœ… <@${user.id}> has been **accepted** into RS32. Welcome aboard, Recruit!`);
        }
        const aboard = textChannel(guild, R.channels.welcomeAboard);
        const dmd = await dm(
          user,
          `Congratulations, you've been accepted into RS32! ` +
            (MAIN_INVITE ? `Join the main server here: ${MAIN_INVITE}` : `Check ${aboard ? `<#${aboard.id}>` : '#welcome-aboard'} for your next steps.`),
        );
        await postLog(guild, new EmbedBuilder().setColor(0x3ba55d).setTitle('Accepted').addFields(
          { name: 'Applicant', value: `<@${user.id}>`, inline: true },
          { name: 'Recruiter', value: `<@${by.id}>`, inline: true },
          ...(note ? [{ name: 'Note', value: note }] : []),
        ).setTimestamp());
        // Add them to the portal roster as a Recruit. Rosters are STRATCOM only, so the portal checks that.
        const added = await portal.addRecruit(by.id, user.id, member.displayName, interaction.member.displayName);
        const rosterNote = !added.ok
          ? ` They're not on the portal roster yet (${added.error}) Ask STRATCOM to add them.`
          : added.added
            ? ' Added to the portal roster as a Recruit.'
            : ` They were already on the portal roster as ${added.name}.`;
        return interaction.editReply(
          `Accepted ${user}. They now have the Accepted role and will get Recruit when they join the main server.` +
            (dmd ? ' I sent them the main server invite.' : ' Their DMs are closed; they can find the invite in #welcome-aboard.') +
            rosterNote,
        );
      }

      if (commandName === 'decline') {
        const reason = interaction.options.getString('reason');
        if (post) {
          await setStatus(post, f, R.tags.declined);
          await post.send(`This application has been declined.${reason ? ` Reason: ${reason}` : ''} Thanks for your interest in RS32.`);
          await post.setLocked(true).catch(() => {});
          await post.setArchived(true).catch(() => {});
        }
        await dm(user, `Thanks for applying to RS32. Unfortunately your application was declined this time.${reason ? ` Reason: ${reason}` : ''}`);
        await postLog(guild, new EmbedBuilder().setColor(info.RED).setTitle('Declined').addFields(
          { name: 'Applicant', value: `<@${user.id}>`, inline: true },
          { name: 'Recruiter', value: `<@${by.id}>`, inline: true },
          ...(reason ? [{ name: 'Reason', value: reason }] : []),
        ).setTimestamp());
        return interaction.editReply(`Declined ${user}.` + (post ? ' Their post is tagged, locked and closed.' : ' (No application post found.)'));
      }
    }
  } catch (e) {
    console.error(e);
    if (!interaction.isRepliable()) return;
    const msg = `Something went wrong: ${e.message}. Check that the bot's role is above the roles it hands out.`;
    if (interaction.deferred || interaction.replied) interaction.editReply(msg).catch(() => {});
    else interaction.reply({ content: msg, ...EPHEMERAL }).catch(() => {});
  }
});

features.setup({ client, allowed, EPHEMERAL });

module.exports = { shared, recruitingCommands, mainCommands, rsvpFields, readLists, rankAutocomplete };

client.login(DISCORD_TOKEN);
