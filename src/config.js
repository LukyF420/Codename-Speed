// All tuning values (speeds, FOV, boost, effects, weapons, NPCs) live here.

// ============================================================================
// CONFIG — all tuning values live here
// ============================================================================
export const CONFIG = {
  // Speeds in units (meters) per second. HUD shows km/h (x3.6).
  // Cruise/boost speed are per plane: see SKINS.
  speedFeelMax: 340,       // speed at which FOV / speed lines / shake are at maximum (Arrow's boost)
  // Speed classes (like 50cc / 100cc / 150cc): every plane's speed in every mode - yours, the other
  // players', all NPCs' - × factor. Turn rates and weapons stay the same, so faster = wider turns.
  // Singleplayer: C in the Singleplayer menu. Multiplayer: the host picks it in the lobby.
  speedClasses: [
    { id: 'subsonic', name: 'Subsonic', factor: 1 },
    { id: 'transonic', name: 'Transonic', factor: 1.4 },
    { id: 'supersonic', name: 'Supersonic', factor: 1.8 },
  ],
  crashStep: 4,            // m: crash checks along the way between two frames, at most this far apart
  accelRate: 1.6,         // how fast speed approaches cruise
  boostAccelRate: 3.0,     // how fast speed approaches boost speed
  decelRate: 0.8,          // how fast speed drops back after boosting
  brakeFactor: 0.45,       // air brake (Ctrl / right mouse): target speed = cruise × this
  brakeDecelRate: 2.5,     // how fast the air brake slows the plane down

  // Boost energy (0..1)
  boostDrain: 0.35,        // per second while boosting
  boostRegen: 0.06,        // per second while not boosting
  boostLockout: 3,         // s: an empty boost bar is locked (no boost, no refill) this long
  ringBoostGain: 0.25,     // energy gained per ring
  ringSpeedKick: 45,       // instant speed added per ring

  // Steering
  maxYawRate: 1.6,         // rad/s
  maxPitchRate: 1.8,       // rad/s — also sets loop size (diameter ≈ 2 · speed / rate)
  steerResponse: 6,        // how quickly steering reaches the target rate
  autoLevel: 1.5,          // how fast the ship rolls upright when W/S are released
  bankAmount: 0.55,        // visual roll per unit of yaw rate
  // Mouse steering (controls "Mouse"): the cursor marks a direction, the plane turns toward it
  // (turn rate = gain × angle to the cursor, up to the max rates) and the cursor moves toward the
  // middle by what the plane turned: the plane flies where the cursor points
  mouseAimGain: 6,         // 1/s: turn rate per radian between the nose and the cursor (full rate at ~15°)
  mouseSteerResponse: 14,  // like steerResponse, but quicker: the mouse should feel direct
  mouseDeadZone: 1.5,      // degrees: no steering this close to the middle (lets the plane level itself)
  mouseReturnDelay: 0.2,   // s without mouse movement, then the cursor glides back to the middle
  mouseReturnTime: 1,      // s until it is (practically) back in the middle = straight flight
  controlsShowTime: 5,     // s the controls picture is shown when a flight starts

  // Camera / speed feel
  fovMin: 68,
  fovMax: 112,
  camDistance: 11,
  camDistanceAtSpeed: 15,
  camHeight: 3.2,
  camFollow: 9,            // higher = stiffer follow
  shakeAtSpeed: 0.22,
  shakeOnBoost: 0.18,

  // Speed lines
  lineCount: 260,
  lineDepth: 160,

  // Track
  seed: 1337,
  trackSegments: 38,
  segmentLength: 250,
  ringCount: 40,
  ringRadius: 14,
  pillarStep: 22,          // distance along track between pillar spawns
  pillarMinOffset: 42,     // closest a pillar may stand to the track center line
  pillarMaxOffset: 120,

  // Open World
  worldSize: 6000,         // square map, edge length in meters
  worldCeiling: 450,       // height of the world border's ceiling
  // City: straight boulevards split the map into blocks; each block holds a few districts
  // (irregular borders) with their own street grid angle, lot size and street width.
  boulevards: [-1500, 0, 1500], // x and z of the straight boulevards (both directions)
  boulevardWidth: 70,
  districtsPerBlock: [2, 4],
  districtAngles: [0, 15, 30, 45, -20, -35, 60], // degrees, picked per district
  lotSize: [110, 150],     // m: one lot + its street (per district)
  streetWidth: [50, 60],   // m (per district) — never narrower than 50 m
  buildingFill: [0.75, 1], // building size within its lot (without the street)
  buildingChance: 0.95,
  buildingGap: 50,         // m: at least this between any two buildings (district borders, frontage)
  frontageDepth: [30, 50], // m: the row of buildings lined up along every boulevard / block edge
  frontageWidth: [40, 80],
  frontageGap: [50, 60],   // m between two frontage buildings
  borderMargin: 20,        // m: buildings stay this far from the world border
  // height rises toward the center: edge height at heightFalloff m and beyond
  heightCenter: 300,
  heightEdge: 25,
  heightFalloff: 2900,
  heightCurve: 2.2,        // higher = the tall center is more compact
  heightJitter: [0.55, 1.25], // each building × this
  buildingMinHeight: 12,
  buildingMaxHeight: 340,  // (Stingray NPCs fly at 380+ m, the ceiling is at 450 m)
  timesSquare: [120, 300], // m: open square (x × z) where the center boulevards cross
  timesSquareTowers: 0.85, // buildings around the square: at least this × the max height
  timesSquareReach: 150,   // m: "around the square"
  billboardRange: 450,     // m from the center: building faces toward it get glowing billboards
  // Twin Towers: a landmark pair northeast of Times Square, turned so the gap between them faces
  // the center. The city is built as usual, then the plaza around them is cleared.
  twinTowers: {
    x: 950, z: -950,       // m: middle of the pair
    size: 56,              // m: each tower is size × size
    height: 360,           // m (other buildings: 340 max; Stingray NPCs fly at 380+)
    gap: 50,               // m between the two towers (like the narrowest streets)
    plaza: 140,            // m: no other buildings this close to the middle
    bridgeY: 220,          // m: bottom of the sky bridge between them
    bridgeWidth: 14,
    bridgeThickness: 8,
    lightBlink: 1.2,       // s: red roof lights blink once per ...
    lightOn: 0.3,          // ... and stay on this long
  },
  bridgeChance: 0.3,       // per pair of tall neighbours, at the center (less toward the edge)
  bridgeMinHeight: 60,     // both buildings at least this tall
  bridgeWidth: 9,
  bridgeThickness: 6,
  spawnHeight: 120,
  borderWarnDistance: 50,  // "WORLD BORDER" text + ceiling glow start this close (walls and ceiling)
  borderGlowDistance: 200, // walls start glowing brighter this far away (visual heads-up at speed)
  borderCamFade: 25,       // m: walls + ceiling fade out while the camera is this close (no screen-filling grid line)
  borderGrace: 3,          // s outside the walls before the plane explodes ("RETURN TO THE MAP")
  // Ceiling (worldCeiling, every mode): above it the engine stalls: no thrust, no steering, the nose
  // drops toward a stallDive° dive (stallTurnRate rad/s), gravity takes speed while climbing and gives
  // it back diving, drag pulls it toward stallGlide × cruise. Restart stallRecover m below the ceiling.
  stallRecover: 30,
  stallDive: 35,
  stallTurnRate: 1.2,
  stallGravity: 25,        // m/s² along the flight path
  stallDrag: 0.6,
  stallGlide: 0.7,
  stallMinSpeed: 25,       // m/s

  // Explosion
  explosionTime: 1.0,      // seconds until respawn
  explosionParticles: 160,

  // Weapons (fire: F). NPC health is npcHealth.
  gunConverge: 300,        // m ahead: guns aim here, the crosshair is drawn here
  // Aim assist (guns + laser, not rockets): a target inside this zone around the crosshair and
  // within reach pulls the crosshair (and the shots) onto it. The plane's direction never changes.
  aimAssistWidth: 0.2,     // zone size as a fraction of the screen width ...
  aimAssistHeight: 0.2,    // ... and height
  aimAssistGunRange: 800,  // m (bullets fly ~900 m); the laser uses laserRange
  aimAssistSnap: 20,       // how fast the crosshair slides onto a target / back to the middle (~0.15 s)
  bulletSpeed: 900,        // m/s, on top of the plane's own speed
  bulletLife: 0.9,         // s  (≈ 900 m range)
  bulletDamage: 8,
  gunInterval: 1 / 12,     // Arrow: 12 shots/s
  twinInterval: 1 / 10,    // Twin: each gun 10 shots/s
  rocketSpeed: 450,        // m/s (+ half the plane's speed at launch)
  rocketTurnRate: 3.0,     // rad/s while homing
  rocketLife: 4,
  rocketCooldown: 1.2,
  rocketDamage: 100,
  lockRange: 700,
  lockTime: 1.5,
  lockConeDeg: 5,          // target must stay this close to the aim direction to lock
  laserRange: 450,
  laserDps: 90,
  laserBeamRadius: 3,      // m of extra hit width around the beam (on top of npcHitRadius) ≈ the visible glow
  laserHeatTime: 3,        // s of firing until overheated
  laserCoolTime: 2,        // s from full heat back to zero
  gunHeatTime: 3,          // machine guns (Arrow, Twin): s of firing until overheated ...
  gunCoolTime: 2.5,        // ... s from full heat back to zero (overheated = no firing until then)

  // NPC planes (open world, harmless)
  npcHealth: 100,
  npcSpeedFactor: 0.75,    // × their plane's cruise speed
  npcRespawn: 5,
  npcHitRadius: 5,
  npcMarkTime: 3,          // s an NPC stays marked (red square) after it comes into view
  npcSpotRange: 1500,      // m, farther NPCs don't count as "in view" (fog ends here)
  npcUnseenReset: 2,       // s out of view before an NPC gets marked again on its next appearance

  // Rewards: gold planes (look + weapon colors only, same stats). Gold Arrow: finish a race with every ring.
  // Progression (rewards.js, checked in main.js). Start: Arrow. Speed classes: 0 Subsonic,
  // 1 Transonic, 2 Supersonic. Times in s.
  progress: {
    stingraySurvive: 120,   // Stingray: survive this long in Survival (any plane, any class)
    haloClass: 2,           // Halo: all rings in a Race at this class (any plane; Twin: just finish)
    goldArrowClass: 2,      // Gold Arrow: with the Arrow, all rings at this class, no crash ...
    goldArrowTime: 35,      // ... finished in under this race time
    goldTwinSurvive: 240,   // Gold Twin: with the Twin, survive this long in Survival ...
    goldTwinClass: 1,       // ... at this class or faster
    goldStingrayKills: 8,   // Gold Stingray: with the Stingray, this many kills in Open World ...
    goldStingrayTime: 120,  // ... within this long after GO!
    goldHaloSurvive: 180,   // Gold Halo: with the Halo, survive this long in Survival, no health pack
  },
  rewardSpacing: 3.5,       // s between two banners at the same moment (unlock, Survival level)

  // Survival (S): the NPC planes hunt you; survive as long as possible
  survivalHealth: 100,
  healthPackInset: 300,    // m: health packs sit in the 4 corners, this far in from both walls ...
  healthPackHeight: 17,    // ... and this high above the ground (ring bottom ~4 m above it)
  healthPackScale: 3,      // size of the ring (3 = 24 m wide), plus and glow
  healthPackHitbox: 48,    // m: edge of the invisible pickup cube
  // Boost packs (Open World + Survival): blue ring with a flame, fill the boost bar.
  // Same size, height and pickup cube as the health packs; they sit in the narrow streets.
  boostPackCount: 8,
  boostPackRadius: 1700,   // m from the map center, spread evenly around it
  boostPackRespawn: 30,    // s until a used pack comes back
  boostPackMarkRange: 1500, // m: blue marker on screen within this distance
  boostPackClear: 25,      // m: buildings beside a boost pack are narrowed to keep this distance
  // Multiplayer: 2 more boost packs from each of these player counts (in the flight) on
  boostPackExtra: [4, 6, 8],
  boostPackExtraRadius: 1000, // m from the center; each pair sits on opposite sides
  healthPackRespawn: 60,   // s until a used pack comes back
  healthPackClear: 200,    // m: no buildings within this square around a pack
  survivalSpeedStep: 0.1,  // hunters get this much faster every minute (+10 %)
  survivalSpawnMin: 1500,  // m: hunters (re)spawn at least this far from you
  playerHitRadius: 3,      // m: how close an enemy shot must pass to hit you
  hunterSpeedFactor: 0.99, // start speed: × their plane's cruise (then +survivalSpeedStep per minute)
  hunterTurnRate: 0.9,     // rad/s (you: 1.6) - you can out-turn them
  hunterBreakOff: 120,     // m: closer than this a hunter breaks off its attack run (instead of ramming you) ...
  hunterBreakOffTime: 2.5, // ... for this many seconds, then comes around again
  hunterAvoidTurnRate: 2.2,// rad/s when pulling up from a building / the ground / the border
  hunterLookAhead: 2,      // s: how far ahead hunters check for obstacles
  hunterClearance: 25,     // m they try to keep above buildings / the ground
  hunterGunRange: 600,
  hunterGunCone: 6,        // deg: they only fire when you're this close to their nose
  hunterGunInterval: 1 / 8,
  hunterGunDamage: 4,
  hunterGunSpread: 1.2,    // deg of random spread
  hunterBulletSpeed: 700,
  hunterBurst: 1.2,        // s of firing ...
  hunterBurstPause: 1.5,   // ... then a pause
  hunterRocketRange: 900,
  hunterRocketCone: 15,
  hunterRocketInterval: 6,
  hunterRocketBoostFactor: 1.1, // rocket speed = your plane's boost speed × this: boosting alone can't escape
  hunterRocketTurnRate: 1.2,
  hunterRocketLife: 5,
  hunterRocketDamage: 25,
  hunterLaserRange: 300,
  hunterLaserCone: 4,
  hunterLaserDps: 20,
  hunterLaserOn: 2,        // s laser cycle: on ...
  hunterLaserOff: 2,       // ... off
  edgeArrowRange: 800,     // m: off-screen hunters closer than this get a red arrow at the screen edge

  // Multiplayer
  netVersion: 9,           // raise it whenever the messages between players change
  netPing: 2,              // s between two "still here" messages
  netTimeout: 12,          // s without any message = connection lost
  netJoinTimeout: 20,      // s to reach the host before giving up
  netRate: 30,             // own state sent per second in flight
  netDelay: 100,           // ms: the others are shown this far in the past, so late messages don't show
  netExtrapolate: 250,     // ms: fly straight on when messages are missing, then stop
  netAwayTime: 1.5,        // s without a state = "away" (hidden tab), plane disappears
  hostEndConfirm: 2,       // s: the host ends the flight by pressing Esc twice within this time
  lobbyMaxPlayers: 8,      // including the host
  lobbyNpcMax: 8,
  lobbyNpcLevels: ['easy', 'normal', 'hard'],
  // Dogfight NPC names: the host picks them at random for each flight, no name twice
  npcNames: ['Fotzblitz', 'Cockspeed', 'Dickdrift', 'Quickshit', 'Shaftshift', 'Messerschwanz', 'Thrustnut',
    'Dickdash', 'Ballspeed', 'Nutjet'],

  // Dogfight (multiplayer): the shooter's own game decides hits, the host keeps health + score
  dogfightLengths: [3, 5, 10, 0], // minutes the host can choose (0 = no limit)
  dogfightDefault: 5,      // minutes, preselected in the lobby
  dogfightHealth: 100,
  dogfightDamage: 0.5,     // × the Singleplayer damage of every weapon (a rocket: 50)
  dogfightRespawn: 3,      // s from being shot down / crashing to the respawn
  dogfightProtect: 2,      // s of protection after a (re)spawn: blinking, can't be hit; firing ends it
  dogfightCrashCredit: 5,  // s: a crash this soon after being hit counts as the hitter's kill
  dogfightResultTime: 8,   // s the final ranking is shown before everyone is back in the lobby
  dogfightHitSend: 100,    // ms: own hits are collected and sent to the host this often
  dogfightMaxHit: 60,      // the host ignores more damage than this in one message
  dogfightFeedTime: 5,     // s a line stays in the kill feed

  // Dogfight NPC planes (host's lobby setting: number + level). They are Survival hunters that
  // chase the player nearest to them. Kills on them count like player kills.
  npcSwitchMargin: 0.1,    // another player must be this much closer (10 %) before an NPC switches
  // speed: × their plane's cruise. turn: × hunterTurnRate. damage: × the hunter weapon damage.
  // spread: × hunterGunSpread. rocketEvery: × hunterRocketInterval
  npcLevels: {
    easy: { speed: 0.85, turn: 0.8, damage: 0.5, spread: 2, rocketEvery: 1.5 },
    normal: { speed: 0.99, turn: 1, damage: 1, spread: 1, rocketEvery: 1 },
    hard: { speed: 1.1, turn: 1.2, damage: 1, spread: 1, rocketEvery: 1 },
  },

  // Elimination Race (multiplayer, no weapons): race along an endless generated track; after
  // elimFirst s the last player is out every elimEvery s, the last one left wins
  elimFirst: 20,           // s of racing (from GO) before the first player is out
  elimEvery: 10,           // s between two eliminations
  elimResultTime: 8,       // s the final standings are shown before everyone is back in the lobby
  elimProgressRate: 10,    // own progress sent to the host per second
  elimStateRate: 4,        // standings sent by the host per second
  elimLastWarn: 5,         // s before an elimination the last player sees "LAST PLACE"
  elimOffWarn: 20,         // m from the corridor edge: "OFF TRACK" warning (Countryside)
  // Singleplayer: bots (elimbots.js). They follow the track (never crash), weaving inside the free
  // room of each biome (botRoom in trackgen.js).
  elimBotCounts: [1, 2, 3, 4, 5, 6, 7],
  elimBotDefault: 3,
  elimBotWeaveTime: 4,     // s: about this often a bot picks a new place in the corridor
  elimBotLookAhead: [0, 250, 500, 750, 1000], // m: a bot keeps to the narrowest free room of these points ahead
  elimBotWeaveSpeed: 20,   // m/s: at most this fast sideways / up / down
  elimBotPackAim: 1000,    // m before a boost pack a bot that goes for it steers there (1000: right after the last one)
  // speed: × their plane's cruise + boost speed (and the speed class). Boost: starts at a bar of
  // boostAt (after waiting boostWait s at it), stops at boostStop.
  // packChance: how often a bot steers for the next boost pack
  elimBotLevels: {
    easy: { speed: 0.9, boostAt: 1, boostStop: 0.5, boostWait: 6, packChance: 0.3 },
    normal: { speed: 1, boostAt: 1, boostStop: 0.25, boostWait: 0, packChance: 0.6 },
    hard: { speed: 1.05, boostAt: 0.5, boostStop: 0.05, boostWait: 0, packChance: 1 },
  },
  // the generated track (trackgen.js): a center line that never turns back (heading within
  // ±75° of north), built in chunks ahead of the leader and removed behind the last racer.
  // Biomes: sections of `section` m in the order City, Countryside, Canyon, Cave (then again).
  // Harder along the track: a pair [start, hardest] goes from the first to the second value over
  // the first rampLength m.
  track: {
    step: 10,              // m between two center line samples
    chunk: 400,            // m of track per chunk (terrain, poles, trees)
    ahead: 2500,           // m built ahead of the leader (fog ends at 1500 m)
    behind: 400,           // m kept behind the last racer
    section: 2500,         // m per biome section
    blend: 400,            // m: Countryside hills fade in / out, Canyon walls grow at its start
    rampLength: 25000,     // m until the hardest difficulty
    base: 60,              // m: center line height in City / Canyon / Cave (+ two waves)
    baseWaves: [15, 8],
    halfWidth: [100, 80],  // m: Countryside corridor (glowing poles at both edges); farther out = off track
    city: {
      street: [80, 55],    // m: half the street width (buildings beyond)
      lot: 60, lotGap: 8,  // m along the track per building, gap between two
      height: [70, 260],   // m: building heights (random)
      above: 60,           // m: but at least this far above the center line
      depth: [40, 80],     // m: building depth away from the street
      bridgeChance: [0.05, 0.22], // per building: a sky bridge across the street
      bridgeLow: 50, bridgeHigh: 95, // m above the center line: the bridge's bottom (bots stay below 40)
      bridgeThick: 9, bridgeWidth: 14,
    },
    canyon: {
      floor: [85, 50],     // m: half the width at the floor
      wallRun: 30,         // m sideways from the floor to the rim
      depth: 30,           // m: floor below the center line
      rim: 110,            // m: rim above the center line
      archChance: [0.03, 0.12], // per 100 m: a rock arch across the canyon
      archLow: 45,         // m above the center line: the arch's bottom (+ up to 20; bots stay below 35)
      archThick: 14, archWidth: 16,
    },
    cave: {
      rx: [60, 42], ry: [42, 34], // m: tunnel half width / half height (± 12 % waves)
      top: 110,            // m: the mountain above the tunnel (above the center line)
      hole: 100,           // m: no terrain this far beside the center line (the tunnel's place)
      spikes: [8, 26],     // stalactites + stalagmites per chunk
      band: [-12, 20],     // m around the center line kept free of spike tips (bots: -6 .. 12)
      crystals: 40,        // glowing crystals per chunk
      fog: 0x07060d,       // fog + sky color deep inside
    },
    terrainHalf: 400,      // m of terrain on each side (hills fade out toward its edge)
    hillHeight: 70,        // m: the highest hills
    clearance: [45, 20, 10], // m above the hills: middle + two waves, never less than minClear
    minClear: 20,          // m: the center line stays this far above every hill inside the corridor
    poleGap: 40,           // m between two corridor poles
    treesPerChunk: 60,
    startS: 150,           // m along the track: the start line
    gridGap: 16,           // m between two start places (all side by side; the start is in the City)
    boostFirst: 600,       // m along the track: the first boost pack
    boostGap: 1000,        // m between two boost packs (every player has their own)
    packHeight: 15,        // m: boost packs above the center line (Cave: on it); sideways within the bots' room
  },

  // Misc
  countdown: 3,
  menuSpinTime: 12,        // seconds per full turn of the plane in the menu
  // menu background: the camera circles the city just inside the world border, looking at the center
  menuOrbitRadius: 2750,   // m from the center (border: 3000; the walls glow brighter within 200 m)
  menuOrbitHeight: 260,    // m
  menuOrbitTime: 240,      // s per lap (slow sideways drift)
  menuLookHeight: 120,     // m: the point above the center it looks at
  // sound settings (menu, bottom left; saved in localStorage 'speed.sound'). volume 0..1.5
  soundDefaults: { wind: { on: true, vol: 1 }, guns: { on: true, vol: 1 }, effects: { on: true, vol: 1 },
    music: { on: true, vol: 1 } },
  musicVolume: 0.35,       // flight music loudness at 100 % on the Music slider
  menuMusicVolume: 0.25,   // menu music loudness at 100 % on the Music slider
  menuMusicGap: 5,         // s of silence before the menu music starts again
  musicFadeOut: 0.4,       // s a music track fades out when switching (flight -> menu, Esc)
  flightMusicDelay: 0.4,   // s after "GO!" (the ding) until the flight music starts
  crashInvulnerable: 1.5,
  fogNear: 150,
  fogFar: 1500,
};
