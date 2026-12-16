// Small saved data for the bot (warnings, levels, tags, polls, giveaways, reminders, tickets).
// Kept in data.json next to the bot. Writes go to a temp file first, so a crash can't leave half a file.
const fs = require('node:fs');
const path = require('node:path');

const FILE = process.env.BOT_DATA_FILE || path.join(__dirname, 'data.json');
let data = {};
try {
  data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {
  data = {};
}

let timer = null;
function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  }, 500);
}
function flush() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(data));
  fs.renameSync(`${FILE}.tmp`, FILE);
}
process.on('exit', flush);
process.on('SIGINT', () => process.exit(0));

// A named section of the data, per server: store.section('warnings', guildId) -> object you can change, then call save().
function section(name, guildId) {
  data[name] ??= {};
  data[name][guildId] ??= {};
  return data[name][guildId];
}
function list(name) {
  data[name] ??= [];
  return data[name];
}

module.exports = { section, list, save, flush };
