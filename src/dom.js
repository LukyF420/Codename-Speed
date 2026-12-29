// References to the HTML elements (HUD, menu, crosshair canvas).

// ============================================================================
// HUD
// ============================================================================
const $ = (id) => document.getElementById(id);
export const speedEl = $('speedval');
export const ringsEl = $('rings');
export const timeEl = $('time');
export const boostEl = $('boostfill');
export const boostBarEl = $('boostbar');
export const messageEl = $('message');
export const flashEl = $('flash');
export const statsEl = $('stats');
export const warningEl = $('warning');
export const outWarnEl = $('outwarn');    // outside the world border walls: countdown
export const outCountEl = $('outcount');
export const menuEl = $('menu');
export const menuScreens = document.querySelectorAll('#menu [data-screen]');
export const controlsSelect = $('controlspick');  // menu: control scheme
export const invertBox = $('invertpick');         // menu: invert up / down (all schemes)
export const controlsTipEl = $('controlstip');     // menu: controls picture at the cursor (hover)
export const controlsShowEl = $('controlsshow');   // flight start: controls picture for a few seconds
export const controlsHelpEl = $('controlshelp');
export const mouseHintEl = $('mousehint');         // Mouse controls, cursor released: "Click to steer"   // Singleplayer menu help line: the scheme's keys
export const soundChecks = document.querySelectorAll('#soundpanel [data-sound]'); // on / off per channel
export const soundSliders = document.querySelectorAll('#soundpanel [data-vol]');  // volume 0..150 %
export const nameForm = $('nameform');
export const nameInput = $('nameinput');
export const nameHintEl = $('namehint');
export const pilotNameEls = document.querySelectorAll('.pilotname');
export const netStatusEls = document.querySelectorAll('.netstatus');
export const createBtn = $('createlobby');
export const joinBtn = $('joinlobby');
export const leaveBtn = $('leavelobby');
export const playerListEl = $('players');
export const playerCountEl = $('playercount');
export const inviteBox = $('invite');
export const inviteInput = $('invitelink');
export const inviteNoteEl = $('invitenote');
export const copyBtn = $('copylink');
export const npcCountSelect = $('npccount');
export const npcLevelSelect = $('npclevel');
export const npcNoteEl = $('npcnote');
export const matchSelect = $('matchtype');
export const matchTimeEl = $('matchtime');
export const elimHudEl = $('elimhud');            // Elimination Race: next elimination, warnings
export const elimListEl = $('elimlist');          // ... the standings, top left
export const elimNextEl = $('elimnext');
export const elimLastEl = $('elimlast');
export const elimWarnEl = $('elimwarn');
export const scoreColEls = [$('scorecol1'), $('scorecol2')]; // ranking: the two value columns
export const killFeedEl = $('killfeed');
export const scoreboardEl = $('scoreboard');
export const scoreHeadEl = $('scorehead');
export const scoreRowsEl = $('scorerows');
export const scoreNoteEl = $('scorenote');
export const startBtn = $('startmatch');
export const flightListEl = $('flightlist');
export const noticeEl = $('notice');
export const startNoteEl = $('startnote');
export const skinSelect = $('skin');
export const skinStatsEl = $('skinstats');
export const killsEl = $('kills');
export const killsValEl = $('killsval');
export const weaponEl = $('weapon');
export const rewardEl = $('reward');
export const brakeEl = $('brake');
export const survivalEl = $('survival');
export const survTimeEl = $('survtime');
export const survLevelEl = $('survlevel');
export const healthBarEl = $('healthbar');
export const healthFillEl = $('healthfill');
export const missileEl = $('missile');
export const hurtEl = $('hurt');
export const healEl = $('heal');
export const healTextEl = $('healtext');
export const modeSelect = $('modepick');  // Singleplayer: Race / Open World / Survival
export const botCountSelect = $('botcount'); // Singleplayer Elimination Race: number of bots
export const botLevelSelect = $('botlevel'); // ... and their level
export const botPickEl = $('botwrap');      // (only shown when that mode is chosen)
export const playButton = $('playbtn');   // Singleplayer: start the chosen mode (Enter)
export const speedClassEl = $('speedclass');     // HUD: class name under the speed
export const classSelect = $('speedclasspick');  // Singleplayer menu: speed class dropdown
export const speedSelect = $('speedtype');       // lobby: speed class
export const xhair = $('xhair');
export const xctx = xhair.getContext('2d');

function resizeCrosshair() {
  xhair.width = window.innerWidth;
  xhair.height = window.innerHeight;
}
resizeCrosshair();
window.addEventListener('resize', resizeCrosshair);
