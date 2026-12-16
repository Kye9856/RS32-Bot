// Connection to the Aegis Portal. The portal decides who may do what, using the same accounts and
// tiers as the website (Member < COCOM < FORSCOM < STRATCOM), and logs it in the portal's change log.
// The bot never sees the portal database: it only asks the portal, with a shared secret.

const { PORTAL_URL, PORTAL_SECRET } = process.env;
const enabled = () => Boolean(PORTAL_URL && PORTAL_SECRET);

async function ask(discordId, body) {
  if (!enabled()) return { ok: false, error: 'The bot is not connected to the Aegis Portal (PORTAL_URL and PORTAL_SECRET in .env).' };
  let res;
  try {
    res = await fetch(new URL('/api/bot', PORTAL_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${PORTAL_SECRET}` },
      body: JSON.stringify({ ...body, discord_id: discordId }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, error: "Couldn't reach the Aegis Portal. Try again in a minute." };
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) return { ok: false, error: 'The portal refused the bot. PORTAL_SECRET must match BOT_API_SECRET on the portal.' };
  if (res.status === 503) return { ok: false, error: 'The bot connection is not switched on in the portal yet (BOT_API_SECRET).' };
  if (!res.ok) return { ok: false, error: data.error || `The portal said no (${res.status}).` };
  return data;
}

module.exports = {
  enabled,
  whoami: (id) => ask(id, { do: 'whoami' }),
  // Gate a command on a tier; the portal logs it.
  check: (id, tier, what) => ask(id, { do: 'check', tier, what }),
  roster: (id, query) => ask(id, { do: 'roster', ...query }),
  calendar: (id) => ask(id, { do: 'calendar' }),
  setRank: (id, target, rank) => ask(id, { do: 'set_rank', target, rank }),
  addRecruit: (id, target, name, recruiter) => ask(id, { do: 'add_recruit', target, name, recruiter }),
};
