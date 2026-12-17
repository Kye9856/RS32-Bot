// RS32 Bot settings. The bot finds roles and channels by NAME.
// If a name below doesn't match your server, change it here (exact spelling, without the #).
// Anything it can't find is skipped and listed in the window when the bot starts.

module.exports = {
  // ---- Security levels, the same tiers as the Aegis Portal ----
  // Each command needs this portal tier: 'member', 'cocom', 'forscom', 'stratcom', or null for anyone.
  // The portal checks it against the person's portal account (invite only, same as the website),
  // so nobody gets more access through the bot than they have on the portal. Every check is logged
  // in the portal's change log. If the portal can't be reached, protected commands are refused.
  // Roster changes (/promote updating the roster, /accept adding to the roster) are always STRATCOM,
  // like on the portal, whatever is set here.
  security: {
    about: null, units: null, ranks: null, command: null, template: null, portal: null, // public info
    roster: 'member', // look someone up on the RS32 roster (notes and Discord IDs only for COCOM and up)
    calendar: 'cocom', // the leadership calendar
    signup: 'member', // the Attending / Maybe / Can't make it buttons on operations
    loa: 'member',
    op: 'cocom',
    promote: 'stratcom',
    interview: 'member', // recruiters also need the Recruiter role in the recruiting server
    accept: 'member',
    decline: 'member',

    // ---- server tools (features.js) ----
    help: null, ping: null, serverinfo: null, userinfo: null, avatar: null, roll: null, coinflip: null,
    rank: null, leaderboard: null, tag: null, suggest: null, ticket: null, // opening a ticket is open to everyone
    poll: 'member', remind: 'member',
    warn: 'cocom', warnings: 'cocom', timeout: 'cocom', untimeout: 'cocom', purge: 'cocom',
    slowmode: 'cocom', lock: 'cocom', unlock: 'cocom', nick: 'cocom',
    clearwarnings: 'forscom', kick: 'forscom', ban: 'forscom', unban: 'forscom',
    announce: 'cocom', embed: 'cocom', giveaway: 'cocom', rolemenu: 'cocom', ticketpanel: 'cocom', tagedit: 'cocom',
    setup: 'stratcom', xp: 'stratcom',
  },

  // Starting settings for the server tools. Change them live with /setup (STRATCOM).
  features: {
    welcome: { channel: null, message: 'Welcome to **{server}**, {user}! You are member #{count}.' },
    leave: { channel: null, message: '**{username}** left the server.' },
    logChannel: 'bot-logs', // message edits and deletes, joins and leaves, roles, voice
    modLogChannel: 'mod-log', // warnings, timeouts, kicks, bans, automod
    suggestionsChannel: 'suggestions',
    levels: { enabled: true, channel: null }, // channel null = announce level-ups where they happened
    automod: { invites: true, words: [], maxMentions: 6, spam: true },
    ticketStaffRole: null, // null = Recruiter in the recruiting server, nobody extra in the main server
  },

  // ---- RS32 Red Sabers | Recruiting server ----
  recruiting: {
    roles: { applicant: 'Applicant', accepted: 'Accepted', recruiter: 'Recruiter', staff: 'Recruiting Staff' },
    channels: { applications: 'applications', log: 'interview-log', welcomeAboard: 'welcome-aboard' },
    tags: { pending: 'Pending', booked: 'Interview booked', accepted: 'Accepted', declined: 'Declined' },
  },

  // ---- Main RS32 server ----
  main: {
    // Role given automatically to people who were accepted in the recruiting server when they join.
    recruitRole: 'Recruit',
    channels: {
      operations: 'operations', // where /op posts sign-ups (falls back to the channel you use it in)
      loa: 'loa', // where /loa posts leave notices
      promotions: 'promotions', // where /promote posts announcements
      welcome: 'welcome', // where new recruits are welcomed
    },
    // Rank roles for /promote, top to bottom. Only the ones that exist in the server are used.
    // When someone is promoted, their other rank roles from this list are removed.
    rankRoles: [
      'Lieutenant Colonel', 'Major', 'Senior Enlisted Advisor', 'Captain', '1st Lieutenant', '2nd Lieutenant',
      'Warrant Officer 4', 'Warrant Officer 3', 'Warrant Officer 2', 'Warrant Officer 1',
      'Sergeant Major of the Marine Corps', 'Sergeant Major', 'Master Gunnery Sergeant', 'First Sergeant',
      'Master Sergeant', 'Gunnery Sergeant', 'Staff Sergeant', 'Sergeant', 'Corporal',
      'Lance Corporal', 'Private First Class', 'Private', 'Recruit',
    ],
  },
};
