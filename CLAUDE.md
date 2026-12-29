# Speed — Project Rules

A browser flying game whose single most important goal is: **it must FEEL fast.**

## Workflow rules (mandatory)

1. **Proposal first, always.** Before ANY change — creating, editing, deleting or moving files,
   downloading/installing anything, or running a command that modifies state — Claude lists
   exactly what will change and why, then stops and waits.
2. **Only an explicit "Go!" from the user authorizes execution.** A Go! covers only the proposal
   it answers. Anything extra, different, or discovered along the way needs a new proposal.
3. **Stop on surprises.** If something unexpected comes up during execution, stop and report it
   instead of improvising.
4. **Read freely.** Reading files and investigating (read-only) is allowed without asking.
5. **No mistakes.** Re-read the relevant code before editing, keep changes small and focused,
   verify the result (syntax + run in the browser where possible), and report honestly what was
   tested and what was not.

## Design rules

6. **Speed feel is the core metric.** Every feature is judged by whether it makes the game feel
   faster or more exciting at speed. Target a stable 60 FPS — a stutter kills the speed feel.
7. Keep it simple and readable. All tuning values (speeds, FOV, boost, effects, weapons, NPCs)
   live in the `CONFIG` block in `src/config.js`.

## Tech

8. Plain JavaScript (ES modules) + Three.js r170, vendored at `lib/three.module.js`.
   No build tools, no npm, no new dependencies without a proposal.
9. Run it:
   ```
   python -m http.server 8000
   ```
   in this folder, then open http://localhost:8000 (opening index.html directly via file:// does
   not work because of ES modules).
10. Repository: https://github.com/LukyF420/Codename-Speed (public). `main` = the stable version,
    `dev` = new work (multiplayer). Work on `dev`; merge into `main` only when the user asks.
    Commit and push only when the user asks, and only after a Go!. GitHub Pages publishes `dev` at
    https://lukyf420.github.io/Codename-Speed/ (switch to `main` once multiplayer is stable), so
    every push to `dev` goes live. Never commit private data.

## Structure

```
index.html          page, HUD overlay, import map
src/config.js       CONFIG — all tuning values
src/core.js         renderer, scene, camera, lights, map groups, shared helpers (clamp, ...),
                    obstacles (turned boxes) + ObstacleGrid (fast point / ray checks)
src/dom.js          references to the HTML elements
src/state.js        shared game state, held keys, mouse buttons + cursor, forward vector, hit marker
src/controls.js     control schemes (WASD / Arrow-Keys / Mouse): reading steer / boost / fire / brake,
                    the keyboard + mouse picture (menu hover tooltip, 5 s at the start of a flight)
src/audio.js        wind noise, beeps, laser hum, flight music; sound channels (wind / guns / effects /
                    music) + settings
src/world.js        ground, race track (pillars + rings), open world city + border
src/trackgen.js     Elimination Race track: endless seeded center line, biomes (City, Countryside, Canyon,
                    Cave), chunks, progress lookup (locate), solid / off-track checks, bots' free room
src/rewards.js      progression: unlocked planes + their conditions' texts (saved in localStorage)
src/planes.js       player ship + plane skins incl. gold versions (SKINS, setSkin, stepSkin)
src/effects.js      speed lines, explosions, per-frame visual effects
src/npcs.js         NPC planes: paths, movement, view markers, damage
src/survival.js     Survival: hunter AI + obstacle avoidance, hunter weapons, player health, levels,
                    health packs + boost packs
src/weapons.js      machine guns, rockets + lock-on, laser; the other players' shots (only drawn)
src/players.js      multiplayer: the other players' planes + the Dogfight NPCs as seen (states, smoothing)
src/elimbots.js     Singleplayer Elimination Race: the bots (follow the track, weave, boost), their planes
src/hud.js          HUD text, plane dropdown, crosshairs, view markers (NPCs, Dogfight planes), Survival HUD
                    + edge arrows
src/menu.js         menu screens (name, main, Singleplayer, Multiplayer) + player name
src/net.js          multiplayer connections (PeerJS): host, guest, heartbeat
src/lobby.js        multiplayer lobby: create / join, player list, match + NPC settings, invite link,
                    start / end of a flight
src/mpnpcs.js       Dogfight NPC planes: the host flies them (Survival hunters, nearest player), sends
                    them; everyone draws their shots and checks hits on the own plane
src/dogfight.js     multiplayer Dogfight: hits, health, kills, match time, shared packs, respawn,
                    kill feed + ranking
src/elimination.js  Elimination Race (multiplayer + Singleplayer against bots): progress, host's elimination clock, standings, HUD,
                    spectating
src/main.js         entry point: input, game flow, flight physics, camera, main loop
lib/three.module.js Three.js r170 (do not edit)
lib/peerjs.min.js   PeerJS 1.5.5 (do not edit)
lib/*-LICENSE.txt   their licence texts (must stay with them)
music/              music files + CREDITS.txt (source, licence, credits; must stay with them)
.nojekyll           GitHub Pages: serve the files as they are
```

A file only imports files listed above it (no circular imports); nothing imports `main.js`.
Where a file above needs something from below, the lower file fills a hook (e.g. `combat` in
weapons.js, `packHook` in survival.js, `connectGame` / `connectMatch` in lobby.js).

## Menu

- Screens (`state.menu`, switched by `showScreen` in menu.js, one `data-screen` block each in
  index.html): `name` -> `main` -> `single` or `multi`; `join` and `lobby` see Multiplayer. Esc goes back to `main`.
- The name screen comes first until a name is saved (1–16 characters, localStorage `speed.name`,
  changed with N in the main menu). While typing, game keys are ignored. Always show names with
  `textContent` and pass names from other players through `cleanName`.
- Main menu: Enter = Singleplayer, M = Multiplayer. Enter presses a screen's `data-default` button.
- Singleplayer screen: one centered row MODE / PLANE / SPEED dropdowns (MODE + SPEED only there, the
  lobby shows PLANE only), the plane stats, a big PLAY button (`data-default`, so Enter = PLAY), the
  help lines. MODE: Race / Open World / Survival / Elimination Race, saved in localStorage `speed.mode`;
  the Survival entry shows the best time of the chosen speed class ("Survival · best 1:17"). No O / S
  keys. Elimination Race shows BOTS (1–7, default 3) + level (easy / normal / hard) dropdowns after
  SPEED (`#botwrap`, localStorage `speed.elimBots`, `speed.elimLevel`). The PLANE dropdown is capped at 260 px
  (its long unlock texts show in full in the open list), so the whole row fits from ~1280 px wide.
- Background (every menu screen): the Open World city, the camera flies a slow circle just inside
  the world border (`menuOrbit*` in `CONFIG`: 2750 m out, 260 m up, 4 min per lap), always looking
  at the center; the normal fog stays, so the center fades into it. The chosen plane spins in front
  of the camera; the harmless NPC planes fly their routes.
- SETTINGS panel (bottom left, every menu screen): CONTROLS dropdown (controls.js, see Controls), then
  SOUND (menu.js): on / off + volume (0–150 %) for four
  channels: Wind (flight noise), Guns (all weapon sounds from everyone: shots, rocket launches, laser
  hum; `beep(..., 'guns')`), Effects (everything else, incl. the lock-on / overheat / MISSILE tones),
  Music. Saved in localStorage `speed.sound`. Inputs give focus back after use, so game keys keep working.
- Music (audio.js, `playMusic('menu' | 'flight')`), both on the Music channel, one track at a time:
  - Flight: `music/fight_looped.mp3` in every flight mode incl. multiplayer, from `flightMusicDelay`
    (0.4 s) after "GO!" (right after the ding) until back in a menu, from the beginning each flight. ONE `AudioBufferSourceNode`
    with `loop` = a seamless, sample-exact loop; `loopStart` / `loopEnd` skip silence left at the
    edges (MP3 encoder padding in some browsers). Loudness at 100 %: `musicVolume` (0.35).
  - Menu: `music/hyperflight_racing.mp3` on every menu screen incl. the name screen + lobby. Plays
    once, then `menuMusicGap` (5 s) silence, then again from the beginning (no loop). Starts with
    the first click / key press (browsers allow no sound before; Esc doesn't count).
    Loudness: `menuMusicVolume` (0.25).
  - Switching: the old track fades out, the new one starts when that fade has ended: never two
    tracks at once. Flight start: the menu music fades during the whole countdown
    (`stopMusic(CONFIG.countdown)`), silent at "GO!". Back to a menu (also Esc during the countdown):
    `musicFadeOut` (0.4 s; a running longer fade is cut short), then the menu track from the start. Files are fetched on the first click / key, decoded once.
  - Every new music file needs a free licence for a public game and an entry in
    `music/CREDITS.txt` + the README Credits (both tracks: CC0, credit optional, given anyway).

## Multiplayer

Lobby (built):
- `multi` screen -> Create lobby; an invite link (`#join=<lobby id>`) opens the `join` screen (name
  first, if none is saved). Both show the privacy notice before anything connects. Then `lobby`.
- The host's browser is the center: guests connect only to the host (WebRTC through PeerJS and its
  free public server). net.js only moves messages, lobby.js gives them their meaning.
- The host owns the player list and the NPC settings and sends the whole lobby (`t: 'lobby'`) after
  each change; guests send `hello`, `skin`, `fly`, `bye`. Everything received is checked (`valid...` in
  lobby.js). Raise `CONFIG.netVersion` whenever messages change: other versions are refused.
- PeerJS is loaded on first use; Singleplayer must never contact it.
- Esc doesn't leave the lobby (it would end it for everyone), only the button does.
- Values: Multiplayer block in `CONFIG`.

Flying together (built, `state.multi`):
- The host picks the match in the lobby (`lobby.match`): Dogfight 3 / 5 / 10 min / no limit
  (default 5), "Elimination Race" or "Fly together" (both no weapons). It can't change while a flight runs.
- The host starts it for everyone (`lobby.flight`); guests can join later. Each player has a `slot`
  (0-7): color and place in the start formation. Esc: a guest goes back to the lobby, the host has to
  press it twice (ends it for all).
- Every plane sends its state (36 bytes, `packSelf` in players.js) 30 times per second over a second,
  unreliable channel; the host passes it on as messages arrive (not per frame), so it also works
  while the host's tab is hidden.
- The others are shown `netDelay` (100 ms) in the past along a smooth curve between two states.
  At top speed a plane is really ~40 m or more ahead of where you see it: that's why in a Dogfight
  the shooter's screen decides hits.
- No state for `netAwayTime` = "away", the plane disappears. A respawn raises the jump counter, so
  the others don't see the plane glide there.
- Fly together: players fly through each other; everyone has their own boost packs.

Dogfight (built, `state.dogfight`, dogfight.js; values: Dogfight block in `CONFIG`):
- Every plane has its weapon (aim assist + lock-on work on players). Damage against players is
  `dogfightDamage` (50 %) of the Singleplayer damage; 100 health. Most kills wins.
- **The shooter's game decides hits** (you hit what you see, i.e. the plane ~100 ms in the past).
  Own hits are collected and sent to the host every 100 ms (`hit`). The host keeps everyone's
  health, kills, deaths and the time, checks what arrives (damage per message capped at
  `dogfightMaxHit`), and sends `hp` to the victim, `kill` + `score` to everyone.
- Shot down (host's `kill`) or crashed (own `crash` to the host): explode, back after 3 s at the
  boulevard crossing farthest from the others, flying along the boulevard, full health, 2 s
  protection (blinking, can't be hit; firing ends it). A crash within 5 s of a hit = the hitter's
  kill. Ramming a player (local check) blows up both, no kill; the host only accepts it if it
  also saw the two planes within 150 m.
- Others' shots are only drawn: the FIRING flag in the plane state (guns: tracers at their rate,
  laser: beam), rockets as a `rocket` message (homing on its target on every screen; the target
  gets the "MISSILE" warning). They hit nothing on your screen.
- Boost + health packs are shared (incl. the extra boost packs for 4+ players): an own pickup (`pack`) is shown at once and sent to the host,
  who keeps the return times and tells the others (late joiners get `packs`).
- Time runs on the host (also while its tab is hidden: setInterval). At the end, or when the
  host presses Esc twice, everyone sees the final ranking for 8 s, then all are back in the lobby.
- HUD: health bar, match time (top), kill feed (top right), kills in the player list, ranking
  while Tab is held. The other players are NOT shown all the time: like NPCs in Open World they get
  a view marker (square in their color + name + distance for 3 s when they come into view, see
  `updateSpotting` in npcs.js). "Fly together" keeps the always-visible name tags.

Elimination Race (built: mode, 4 biomes, Singleplayer bots; `state.elim`, world `elim`,
elimination.js + trackgen.js; values: Elimination Race block + `track` in `CONFIG`):
- Lobby match option "Elimination Race (no weapons)" (`lobby.match.elim`). Needs ≥ 2 players; no
  joining a running race (start button off, `fly` refused). At every start the host picks a new
  `lobby.match.seed`; everyone builds the same track from it (`buildTrack`).
- Track (trackgen.js): center line sampled every 10 m; heading = 3 sine waves (sum ≤ 75°, tightest
  turn ~500 m), so it never turns back and z keeps falling (that makes `locate` easy: binary search
  on z, then walk to the nearest sample). Built in 400 m chunks from the last racer to 2.5 km ahead
  of the leader, removed behind (terrain strip ±400 m, columns every 8 m within ±160 m, 40 m
  beyond). The ground plane follows the camera (40 m tiles, green tint, 0.5 m lower). Terrain
  triangles are counter-clockwise seen from above (faces up: the other way round they're hollow).
- Biomes (`biomeAt`): sections of `section` (2500) m in the fixed order **City → Countryside →
  Canyon → Cave**, then again; the start line is in the City. **Harder along the track**: every
  pair [start, hardest] in `CONFIG.track` goes from the first to the second value over the first
  `rampLength` (25 km): narrower streets / corridor / canyon / cave, more sky bridges, arches,
  spikes. Center line height: Countryside follows the hills (averaged, clearance waves, never below
  `minClear` above a hill in the corridor); City / Canyon / Cave a gentle wave around `base` (60 m);
  the hills fade in / out over `blend` (400 m), so the heights join smoothly.
  - City: flat street (half width `street` 80 → 55 m) between buildings (one per side every 60 m,
    8 m gaps, 70–260 m tall but ≥ 60 m above the track, 40–80 m deep), sky bridges across the street
    (chance 5 → 22 % per building, bottom 50–95 m above the center line).
  - Countryside: hills, fields, trees, glowing poles at ±`halfWidth` (100 → 80 m): cyan left, pink right.
  - Canyon: sandy floor 30 m below the center line (half width 85 → 50 m), walls rising over 30 m
    to the rim 110 m above it, plateau beyond; the walls grow over its first 400 m; rock arches
    across it (3 → 12 % per 100 m, bottom 45–65 m above the center line).
  - Cave: an elliptic tunnel (`rx` 60 → 42, `ry` 42 → 34 m, ±12 % waves) through a mountain 110 m
    above the center line, rock faces with an elliptic hole at both mouths, stalactites +
    stalagmites (8 → 26 per chunk; tips never inside `band` −12 .. +20 m), glowing crystals; deep
    inside, the fog + sky turn dark (`followGround`).
- Solid (`solidAt`, from the same functions the meshes are built from): ground + canyon walls,
  buildings, sky bridges, arches, trees, the tunnel wall (1.5 m plane size), spikes = crash:
  explode, back on the track where you crashed after 1 s. Off track (`corridorAt`): only at the
  side past the corridor (City: street, above the roofs; Countryside: the poles; Canyon: past the
  rim): back on the center line at the same place, 70 % speed, short protection, "OFF TRACK"
  (shown within 20 m of the poles in the Countryside only). Above: only the stalling ceiling.
- Boost packs (same blue model as in the city, `boostPackModel` in survival.js): every `boostGap`
  (1000) m from `boostFirst` (600) m, left / middle / right inside the bots' free room (from the
  seed: the same for everyone), `packHeight` (15) m above the center line (Cave: on it). **Every player has their own**:
  taking one hides it only on your screen (no messages). Pickup like in the city (48 m cube, fills
  the bar + ends the lockout, not at a full bar). Only the packs near the racers exist (elimination.js).
- Start: all side by side on the start line (16 m apart by slot). No weapons, players fly through
  each other, name tags like "Fly together". The other players' planes live in the scene (not the
  city's group).
- Each player measures its own progress (m along the track) and sends `eprog` 10×/s; the host keeps
  everyone's, starts the clock at its own GO (fallback: 2 s after the countdown should have ended),
  eliminates the one furthest behind after `elimFirst` (20) s and then every `elimEvery` (10) s,
  and sends the standings (`estate`, 4×/s and at every change). Leaving / disconnecting = out. One
  left = winner; host Esc twice = the one furthest ahead wins. Standings shown `elimResultTime` (8) s,
  then everyone is back in the lobby.
- Out: the own plane disappears (also for the others: `hiddenPlayers` in players.js), "ELIMINATED ·
  nth place · watching <leader>", the camera follows the leader.
- HUD: standings list top left (`#elimlist`, replaces the lobby's flight list in a race): place, name
  in its color (own row ▶), gap to the leader (10 m steps); the last one racing red, those out at
  the bottom greyed with OUT. "NEXT OUT IN n" top center (red in the last 5 s), "LAST PLACE" for the
  last player in the last 5 s, standings board while Tab is held (GAP, STATUS) and at the end.
- Sound: when another racer is out, everyone still racing hears a falling two-tone (Effects).
- Singleplayer (MODE "Elimination Race"): the same race against 1–7 bots, only in this browser
  (no PeerJS). elimination.js runs as its own host (`solo`): messages go straight to the functions,
  the clock is the game's clock (stops with the tab), standings every frame. You start in the middle
  of the line (`SOLO_SLOTS` in elimbots.js), a new seed every race. Esc leaves at once; after the
  result: back to the Singleplayer menu. Unlocks nothing.
- Bots (elimbots.js, values `elimBot*` in `CONFIG`): no physics, they move along the track at their
  plane's cruise / boost (× speed class × level speed), weave inside the biome's free room (`botRoom`:
  City ±75 % of the street, 0–40 m up; Countryside ±65 %, 10–45 m; Canyon ±55 % of the floor,
  0–35 m; Cave ±35 % of `rx`, −6..12 m; the first 30 m after a cave: still the cave's), up to 20 m/s,
  keeping to the narrowest room of the next 1000 m (`elimBotLookAhead`), clamped to the room where
  they are: they never crash or leave it (a test checks the room, the center line and every pack
  over 30 km). Own boost packs: a bot
  steers for the next one with its level's `packChance` (easy 30 %, normal 60 %, hard always),
  right after passing the last one; inside the 48 m cube = full bar. Boost like a player (same energy bar,
  drain, refill, lockout): start at `boostAt`, stop at `boostStop`. Levels: easy 90 % speed + rare
  boosts, normal 100 %, hard 105 % + boosts whenever the bar allows. Planes in turn (Arrow, Twin,
  Stingray, Halo), random names from `CONFIG.npcNames` (none twice), name tags like players.

Dogfight NPCs (built, mpnpcs.js; values: `npcSwitchMargin`, `npcLevels` in `CONFIG`):
- Optional, set by the host in the lobby: 0-8 (default 0), easy / normal / hard; Dogfight only,
  can't change while a flight runs. Types in turn: Arrow, Twin, Stingray, Halo, Arrow, ...
- Names: the host picks them at random from `CONFIG.npcNames` (10 names) at every flight start,
  none twice (`lobby.npcs.names`: indices, sent with the lobby state, so late joiners get them).
- The host's game flies them with the Survival hunter AI (`flyHunter`: chase with a lead, dodge
  buildings, break off attack runs). Each hunts the nearest player in the air (also protected
  ones; it only fires at players that can be hit) and switches only when another one is 10 %
  closer. NPCs don't attack each other. Shot down: back after 5 s, ≥ 1.5 km from every player.
- Levels (× Survival start values): easy 85 % speed, slower turns, half damage, wider spread,
  fewer rockets; normal = Survival start; hard 110 % speed, faster turns, otherwise like normal
  (damage, aim, rockets).
- The host sends all NPCs 30 times per second in one fast message (type 2: per NPC the 36-byte
  plane state + the id of the player it hunts); everyone (host too) shows them like players.
  When the host's tab is hidden they stop and disappear for everyone until it is back.
- Weapons: the host decides when an NPC fires (FIRING flag; rockets as `nrocket`). Every game
  draws the shots itself and only hits on the OWN plane count (`hurtHook` in survival.js); the
  damage goes to the host as `hurt`.
- Your hits on NPCs: your screen decides (`hit` with `npc`), the host keeps their health. They
  take the same `dogfightDamage` share as players. **An NPC kill counts like a player kill**
  (score, boost refill). Ramming an NPC blows up both (no kill); a crash within 5 s of a player's
  hit = that player's kill.
- NPC scores: the host also keeps each NPC's kills and deaths (sent in `score` as `npcs`). An NPC
  gets the kill when it shoots a player down, or when the player crashes within 5 s of its hit
  (a player's hit comes first). NPCs are in the ranking (red name + "NPC" tag) and ranked like
  players, but **only a player can win**: the header names the best player even if an NPC is ahead.
- HUD: NPC view markers (red square + distance), red edge arrows for NPCs hunting you within
  800 m, orange for their rockets at you, "MISSILE" warning.

## Game modes

- **Speed classes** (like Mario Kart's 50cc / 100cc / 150cc; `speedClasses` in `CONFIG`):
  Subsonic × 1, Transonic × 1.4, Supersonic × 1.8. One factor (`speedFactor()` in state.js) for
  every speed in every mode: own cruise + boost (so the brake speed too), Open World NPCs, Survival
  hunters + their rockets, Dogfight NPCs (on top of their level). Turn rates and weapons stay the
  same, so turns get wider (Arrow at cruise: 94 / 131 / 169 m radius; braking 42 / 59 / 76 m).
  Singleplayer: SPEED dropdown next to the plane in the Singleplayer menu, saved in
  localStorage `speed.class`. Multiplayer: the
  host picks it in the lobby (`lobby.speed`, SPEED dropdown), can't change while a flight runs; a
  new lobby starts with the host's Singleplayer class. Shown under the speed in the HUD.
- Crash checks run along the whole way since the last frame, at most `crashStep` (4 m) apart, and
  ramming uses the closest point of that way (fast planes move ~10 m per frame; sky bridges are 9 m).
- **Race**: fly through 40 rings along a canyon track against the clock. A crash respawns
  you at the last ring. No walls; the stalling ceiling at 450 m (see Flight).
- **Open World**: free flight over a 6 × 6 km city. A glowing world border (4 walls + a ceiling
  at 450 m) surrounds the map. Outside a wall: "RETURN TO THE MAP" + a 3 s countdown (beep each
  second, pulsing red edges, `borderGrace`); back inside cancels it, at 0 the plane explodes (a
  normal crash; Survival: game over). The ceiling stalls the engine (see Flight). Same in every
  city mode (Survival, Dogfight, Fly together). A crash respawns you above Times Square.
  The "WORLD BORDER" warning and the ceiling glow start 50 m away (`borderWarnDistance`); the walls
  already start glowing brighter from 200 m (`borderGlowDistance`). Walls + ceiling fade out while
  the camera is within `borderCamFade` (25 m), so no grid line covers the screen.
- **The city** (world.js, all values in the City block of `CONFIG`):
  - 4 straight 70 m boulevards (x and z = -1500 / 0 / 1500) split the map into 16 blocks. A row of
    buildings lined up with the boulevard runs along every block edge (frontage).
  - Inside, each block has 2–4 districts (irregular borders: nearest seed point), each with its own
    street grid angle (0, ±15–60°), lot size (110–150 m) and street width (50–60 m). ~1950 buildings.
    No two buildings are closer than 50 m (`buildingGap`, like the narrow streets of the first map).
    A building that doesn't fit is tried smaller before it is dropped.
  - Heights rise toward the center (~25 m at the edge, up to 340 m). Times Square: an open
    120 × 300 m square where the center boulevards cross (you start above it), ringed by the
    tallest towers; faces toward the center within 450 m carry glowing abstract billboards.
  - Sky bridges (~50) join tall neighbours across their street, more toward the center; you can
    fly under them, touching one is a crash.
  - Twin Towers (`twinTowers` in `CONFIG`): a landmark pair at (950, -950), ~1.3 km northeast of
    Times Square. Two 56 × 56 m towers, 360 m tall (the tallest in the city), 50 m apart, turned so
    the gap faces the center, a sky bridge between them at 220 m. Dark glass with glowing vertical
    light stripes (canvas texture), blinking red roof lights (`blinkTowerLights`). The city is built
    as usual, then the 140 m plaza around them is cleared (checked last, so the random numbers and
    the rest of the layout stay the same). Not a copy of a real building.
  - Every obstacle is a box turned around the vertical axis (bridges also have a bottom height);
    all collision / line-of-sight / laser / NPC path checks go through `ObstacleGrid` (core.js).
- **Survival**: Open World map, the 8 NPC planes hunt you; survive as long as possible.
  See the Survival section.
- Every crash (pillar, building, ground, 3 s outside the walls) makes the ship explode, then it respawns after
  about 1 s with a short blinking safe period (not in Survival: there a crash ends the run).

## Flight

- Ceiling (`worldCeiling`, 450 m, every mode; Race + Elimination Race: `skyCeiling` in world.js,
  following the camera): above it the engine stalls (`state.stalled`, main.js): no thrust, no
  boost, no steering, engine glow off (also for the others: STALLED flag), "ENGINE STALL",
  sputtering. The nose turns toward a `stallDive` (35°) dive, same heading, wings level
  (`stallTurnRate`); gravity (`stallGravity`) takes speed while climbing and gives it back diving,
  drag pulls it toward `stallGlide` × cruise. `stallRecover` (30 m) below the ceiling the engine
  starts again. Weapons still work. (A 60° climb at 1080 km/h rises ~105 m above it.)

- Free rotation around the ship's own axes: pitch is unlimited, so loops are possible
  (intentional — do not add a pitch clamp back). The camera's "up" follows the ship.
- Auto-level: only while W/S are released, the ship rolls itself upright — also when upside down
  (half loop + release = turn back). Strength: `CONFIG.autoLevel`.
- Loop size depends on speed and `CONFIG.maxPitchRate` (diameter ≈ 2 · speed / rate).
- Boost lockout: when the boost bar runs empty it is locked for `boostLockout` (3 s): no boost, no
  refill, bar blinks dark red. Then it refills (holding boost gives only a split-second burst and
  locks again). Hitting a race ring adds energy and ends the lockout; so does a boost pack.
- Boost packs (Open World + Survival): 8 blue spinning rings with a flame, same size, height (17 m)
  and 48 m pickup cube as the health packs. They sit in a district street between two facing
  buildings, spread evenly ~1.7 km around the center (`boostPackSpots` in world.js); the buildings
  beside a pack are narrowed so every wall stays 25 m away (`boostPackClear`).
  Pickup fills the boost bar, ends the lockout, blue glow on the bar; not used at a full bar.
  Back after 30 s. Blue square + "BOOST" distance on screen within 1500 m, no edge arrows.
  Multiplayer: 6 more spots ~1 km from the center (3 opposite pairs, 15° off the boulevards);
  one pair is in use from 4 players in the flight on, the next from 6, the last from 8
  (`boostPackExtra`; `p.on` = in use). They are part of the city in every mode, only hidden.
  Values: `boostPack*` in `CONFIG`.
- A kill (Open World, Survival, Dogfight) fills the boost bar like a boost pack (`fillBoost`).
- Air brake (held; right click, or Ctrl in the Arrow-Keys controls): slows to `brakeFactor` (45 %)
  of the plane's cruise speed — below every NPC's speed, so you can sit behind a target. Brake wins
  over boost (no boost energy used). WASD brakes with the mouse because browsers never let a page
  block Ctrl+W (close tab).

## Planes (skins)

- Chosen in the menu (dropdown or A / D); the preview plane spins slowly; choice is saved in
  localStorage per mode: `speed.skin` (Singleplayer), `speed.skin.multi` (Multiplayer screens + flights;
  the first time it keeps the current plane).
- Defined in `SKINS` in `src/planes.js` (look, speeds, weapon, muzzles, crosshair color).
  Steering is the same for all; speeds differ:

  | Plane    | Look                                   | Cruise    | Boost      | Weapon |
  |----------|----------------------------------------|-----------|------------|--------|
  | Arrow    | original                               | 540 km/h  | 1224 km/h  | machine gun (nose) |
  | Twin     | 2 fuselages, 2 cockpits, 2 engines     | 450 km/h  | 1368 km/h  | double machine gun (both noses) |
  | Stingray | delta flying wing, 3 engines           | 648 km/h  | 1044 km/h  | heat-seeking rockets |
  | Halo     | ring wing, 3 engines                   | 630 km/h  | 1404 km/h  | laser (450 m, overheats) |

## Weapons (hold the fire button of the chosen controls: left click, or C with Arrow-Keys)

- Guns aim at a point `CONFIG.gunConverge` (300 m) ahead; the crosshair is drawn there.
- Aim assist (guns + laser, not rockets): a target inside the assist zone (20 % × 20 % of the
  screen around the crosshair, faint corner brackets), within reach (guns 800 m, laser 450 m) and
  not behind a building pulls the crosshair onto it (~0.15 s slide); guns lead moving targets, the
  laser beam bends from the nose toward it. The plane's direction never changes. No target in the
  zone = the crosshair slides back to the middle. Values: `aimAssist*` in `CONFIG`.
- Machine guns (Arrow, Twin) overheat like the laser: 3 s of firing, then locked until cooled
  down (2.5 s, a little longer than the laser's 2 s). Heat in the weapon line + an arc around the
  crosshair. Rockets don't overheat. (Survival hunters' guns don't overheat.)
- Rockets: lock = NPC within 700 m inside a 5° cone for 1.5 s (cone doubles once locked).
  Locked rockets home in; unlocked ones fly straight.
- Laser: instant hit, 450 m range, 90 dmg/s, overheats after 3 s, ~2 s cool-down. The beam has
  3 m of hit width (`laserBeamRadius`, about the visible glow) on top of the NPC hit radius. Drawn as a
  white core, a violet glow and a wide soft haze, with a flickering flash at the nose.
- Left click only fires in flight; in the menu the mouse stays free for the dropdowns.
- Every plane has its own crosshair (`drawCrosshair`). Hit marker on hits, red on kills.
- All weapon numbers are in the Weapons block of `CONFIG`.

## Progression — unlocking planes

- Every plane has a gold version: same shape, stats, weapon and crosshair color — only the look
  (gold body, black chrome accents, amber glass, own reflection map) and the weapon effect colors
  (gold tracers / rocket + flame / molten gold laser) differ.
- Everyone starts with the **Arrow** only. The other three planes, any order, any plane flown:
  - Twin: finish a Race (missed rings are fine).
  - Stingray: survive 2:00 in Survival (any speed class).
  - Halo: all 40 rings in a Race at Supersonic (crashes allowed).
- Gold planes: challenges flown **in that plane** (not its gold version); they only count once
  all four planes are unlocked. Each is a different kind of challenge:
  - Gold Arrow: all 40 rings at Supersonic, no crash, race time under 35 s (precision at top
    speed; the Arrow needs ~32 s just cruising, so it needs good boost use). If the Halo is the
    last plane unlocked, one such Arrow run can give both.
  - Gold Twin: survive 4:00 in Survival at Transonic or faster (endurance).
  - Gold Stingray: 8 kills within the first 2:00 of an Open World flight (hunting against the clock).
  - Gold Halo: survive 3:00 in Survival without picking up a health pack (no safety net).
- Numbers: `CONFIG.progress`. Checked in main.js: race conditions at the finish, Survival / Open
  World ones every frame (`checkProgress`). Only Singleplayer counts; Survival kills don't count for
  Open World.
- Saved in localStorage `speed.progress` (the old `speed.unlocks` is ignored: everyone got a fresh
  start with this system). Locked planes are greyed out in the dropdown with their condition;
  A / D skip them; a saved locked plane falls back to its normal version, else the Arrow.
- **Multiplayer: all four planes are free** (the Multiplayer, join + lobby screens and their flights;
  `setMultiplayer` in rewards.js, switched in main.js on every screen change). Gold planes need the
  progression in both. Multiplayer never unlocks anything.
- An unlock shows a gold banner ("★ TWIN UNLOCKED ★ 2 / 8") + fanfare. Banners (also the Survival
  level-ups, which happen at the same moments) go through one queue, `rewardSpacing` apart.

## NPC planes (Open World)

- 2 of each type, harmless, at 75 % of their plane's cruise speed, 100 health, respawn after 5 s.
- Paths: Arrow along the boulevards at 35 m; Twin following the rooftops (~30 m above);
  Stingray figure eights at ~380–415 m; Halo circles around the whole map (r 2.7 / 2.55 km).
- Paths are pre-sampled and lifted clear of buildings by `fitAltitude`. Ramming an NPC blows up both.
- Kills are counted in the top left.
- View markers: when an NPC comes into view (on screen, within 1500 m, not behind a building) it
  gets a red square with its distance for 3 s. It is marked again only after it was out of view
  for 2 s (or respawned). Values: `npcMarkTime`, `npcSpotRange`, `npcUnseenReset`.

## Survival

- 100 HP (red bar above the boost bar). No healing over time: only health packs. Hits flash the
  screen edges red.
- Health packs: one in each corner, 300 m in from both walls, centre 17 m above the ground, on a pad
  kept free of buildings (200 m).
  Spinning green ring (24 m wide, `healthPackScale` 3) with a plus; pickup = flying into an
  invisible 48 m cube around it. Heals to
  full (green flash, "+HEALTH"), comes back after 60 s, isn't used up at full health. Shown with a
  green square + distance on screen, green edge arrow off screen (any distance). Any crash (building, ground, 3 s outside the walls, ramming a hunter) or 0 HP = game over:
  "SURVIVED m:ss · kills · best". Best time per speed class saved in localStorage
  (`speed.survivalBest` for Subsonic, `speed.survivalBest.<class id>` for the others), shown in the
  Survival entry of the MODE dropdown for the chosen class.
- Hunters spawn ≥ 1.5 km away near the map edge (also after being shot down, 5 s later). They chase
  with a lead, turn slower than you, look 2 s ahead and pull up for buildings / ground / border,
  break off attack runs closer than 120 m (instead of ramming). A hunter that still flies into
  something explodes and counts as your kill.
- Hunter weapons by type (weaker than yours, only fired inside a narrow cone with a clear line):
  Arrow / Twin gun bursts, Stingray homing rockets (110 % of YOUR plane's boost speed, so only sharp maneuvers
  shake them, not boosting; "MISSILE" warning; hits are checked along the rocket's path each
  frame, relative to the player, so a fast rocket can't skip through the plane),
  Halo red laser in on/off cycles.
- Speed: start at `hunterSpeedFactor` (99 %) of their plane's cruise, +10 % every minute
  ("HUNTERS FASTER · LEVEL n" banner), no cap.
- Off-screen hunters within 800 m get red arrows at the screen edge (incoming rockets: orange).
- Survival kills do NOT count toward Open World unlock conditions (see Progression).
- All numbers: Survival block in `CONFIG`.

## Controls

Main menu: Enter = Singleplayer, M = Multiplayer, N = change name. Singleplayer menu: Enter = PLAY
(the mode chosen in the MODE dropdown), A / D = switch plane, Esc = back (mode / speed: dropdowns only).
Esc returns to the Singleplayer menu from any flight.

Flight controls (controls.js, `SCHEMES`): chosen in the CONTROLS dropdown at the top of the
SETTINGS panel (bottom left, every menu screen), saved in localStorage `speed.controls`.
**Exclusive: only the chosen scheme's keys work in flight** (Esc and Tab work in all).

| Scheme | Steer | Boost | Fire | Brake |
|--------|-------|-------|------|-------|
| WASD (default) | W A S D | Shift | left click | right click |
| Arrow-Keys | arrow keys | Space | C | Ctrl |
| Mouse | point the cursor where you want to fly | Shift | left click | right click |

- "Invert up / down" checkbox under the CONTROLS dropdown (controls.js, localStorage `speed.invert`,
  **on by default**), for every scheme: on = up (W / Arrow Up / cursor above the middle) = nose down,
  flight-stick style; off = nose up.
- Mouse steering: "fly where the cursor points". The cursor's angle from the middle of the view
  (from the camera's current FOV) sets the turn rate: `mouseAimGain` (6) × angle, up to the max rates
  (reached at ~15°), eased in quicker than with keys (`mouseSteerResponse` 14 instead of 6),
  nothing inside `mouseDeadZone` (1.5°, so auto-level works). After each turn `followTurn` moves the
  cursor toward the middle by the angle the plane turned (never past it), so it reaches the middle
  when the nose points there.
- Mouse controls use pointer lock in flight, so the cursor can't leave the window: locked when a
  mode starts by key press (or a left click in flight, which then doesn't fire). The browser hides
  the locked cursor and only reports movement: controls.js keeps its own position (clamped to the
  window, starting in the middle) and the HUD draws a small white dot + ring there. Esc always
  releases the lock first (browser, can't be stopped): the first Esc only frees the cursor
  (`escFreesMouse`), the second leaves the flight. While released the plane flies straight and
  "Click to steer" shows. Leaving a flight releases the lock.
- No mouse movement for `mouseReturnDelay` (0.2 s): the cursor glides back to the middle (95 % in
  `mouseReturnTime`, 1 s), so the plane returns to straight flight; any movement stops the glide.
- The picture (simple keyboard + mouse, the scheme's keys lit: steer yellow, boost blue, fire red,
  brake orange, with a legend) shows at the cursor while hovering the dropdown, and fades in at the
  bottom of the screen for `controlsShowTime` (5 s) when any flight starts.
- The Singleplayer menu help line and the HUD weapon line (`[LEFT CLICK]` / `[C]`) show the chosen
  scheme's keys. Ctrl+A / S / D are only blocked in the Arrow-Keys scheme.
- Dogfight: hold Tab for the ranking.
