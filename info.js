// Text for /about, /units, /ranks and /command. Edit freely.
const { EmbedBuilder } = require('discord.js');

const RED = 0xe5383b;

function about() {
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle('RS32 Red Sabers')
    .setDescription(
      'A squadron-run military roleplay group on GTA V. Our area of operations is the whole map: ' +
        'San Andreas, Roxwood and Cayo Perico.\n\n' +
        'Every operation gets a brief, a plan and a debrief. We keep a clear chain of command, ' +
        'train new members properly, and promote on merit.',
    )
    .addFields({ name: 'More', value: '`/units` · `/ranks` · `/command` · `/template` to apply' });
}

function units() {
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle('RS32 units')
    .addFields(
      { name: 'Red Sabers', value: 'Fixed-wing pilots flying close air support and precision strikes.' },
      { name: 'Sky Reapers', value: 'Titan gunship crews flying Reaper 1, 2 and 3.' },
      { name: 'AWACS Operations', value: 'Airborne tracking, control and comms. The eyes in the sky.' },
      { name: 'Ground forces', value: 'Alpha and Bravo companies: infantry, convoys and assaults.' },
    );
}

function command() {
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle('Squadron command')
    .addFields(
      { name: 'Squadron Commanding Officer', value: 'J. “Deathwish” Crow' },
      { name: 'Squadron Executive Officer', value: 'K. “Kye” Swanson' },
      { name: 'Senior Enlisted Advisor', value: 'DeathHawk' },
      { name: 'Red Sabers Flight 1 Lead', value: 'Maj Reign', inline: true },
      { name: 'Red Sabers Flight 2 Lead', value: 'Capt Raider', inline: true },
      { name: '​', value: '​', inline: true },
      { name: 'Sky Reapers Flight 1 Lead', value: 'Capt Kpunch', inline: true },
      { name: 'Sky Reapers Flight 1 Acting Lead', value: '2ndLt UN4TUN8 S0N', inline: true },
    );
}

function ranks() {
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle('RS32 ranks')
    .addFields(
      {
        name: 'Squadron ranks',
        value: [
          '**O-5 Lieutenant Colonel**: Senior Squadron Commander',
          '**O-4 Major**: Squadron Commander / XO, keeps checkride pilot qualification',
          '**SEA Senior Enlisted Advisor**: standards and discipline across all flights',
          '**O-3 Captain**: leads and plans operations, files reports',
          '**O-2 1st Lieutenant**: leads flights, can instruct IJT and AJT',
          '**O-1 2nd Lieutenant**: can recruit after the recruiters course, helps train recruits',
          '**Recruit**: complete the SOA, then pass the checkride to earn a commission',
        ].join('\n'),
      },
      {
        name: 'Warrant officers',
        value: 'WO4 · WO3 · WO2 · WO1\nFor enlisted pilots and gunners. WO1 and WO2 are commissioned; WO3 and WO4 are not.',
      },
      {
        name: 'Staff NCOs',
        value: 'E-9 SgtMaj of the Marine Corps · E-9 SgtMaj · E-9 MGySgt · E-8 1stSgt · E-8 MSgt · E-7 GySgt · E-6 SSgt',
      },
      { name: 'NCOs and enlisted', value: 'E-5 Sgt · E-4 Cpl · E-3 LCpl · E-2 PFC · E-1 Pvt' },
    )
    .setFooter({ text: 'BFM: Basic Fighter Maneuvers · CAS: Close Air Support' });
}

module.exports = { about, units, command, ranks, RED };
