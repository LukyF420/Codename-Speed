# Codename: Speed

A browser flying game with one goal: **it has to feel fast.**
Plain JavaScript + Three.js, no build tools, no install.

**Play online: https://lukyf420.github.io/Codename-Speed/**

## Run it locally

    python -m http.server 8000

Then open http://localhost:8000 (opening index.html directly does not work, because
of ES modules).

On the first visit you enter a name (saved in your browser). The main menu then offers
**Singleplayer** and **Multiplayer**.

## Multiplayer (in development)

Create a lobby, send the invite link to your friends (up to 8 players) and pick your planes.
The host chooses the match:

- **Dogfight** (3, 5 or 10 minutes, or no limit): every plane has its weapon, 100 health, and
  the most kills wins. Shot down = back after 3 s, far away from the others, with 2 s of
  protection (firing ends it). A crash right after being hit counts as the hitter's kill;
  ramming someone blows up both. Boost and health packs are shared. Hold **Tab** for the ranking.
  The other planes aren't shown all the time: they get a marker for a few seconds when they come
  into view.
- **NPC planes** (Dogfight, optional): the host adds 0–8 and picks easy, normal or hard. Each one
  hunts the player nearest to it and gets a random name. Shooting one down counts like a player
  kill. NPCs are in the ranking with their own kills and deaths, but only a player can win.
- With 4, 6 and 8 players in a flight, 2 more boost packs appear each time.
- **Elimination Race:** no weapons. Everyone races along a new, randomly generated track through
  four biomes in turn: a city street between towers with sky bridges, rolling countryside between
  glowing poles, a deep canyon with rock arches and a dark cave with stalactites. The track gets
  narrower and harder the farther you get. After 20 s the player furthest behind is out,
  then again every 10 s, until the last one left wins. Boost packs every kilometer: everyone has
  their own, so nobody can take yours. The standings are in the top left corner. Leaving the corridor puts you back on the track; a crash
  puts you back where you crashed. Players who are out watch the leader. Needs at least 2 players;
  nobody can join a race that is already running. Hold **Tab** for the standings.
- **Fly together:** no weapons, just flying over the city.

Esc goes back to the lobby (as the host: press it twice; in a Dogfight this shows the final
ranking, then everyone is back in the lobby).

There is no game server: guests connect directly to the host's browser (WebRTC). The host and
the guests can therefore see each other's IP address, and so can the connection services used
(PeerJS, Google STUN). Only share invite links with people you trust. Singleplayer doesn't
contact these services.

## Game modes (Singleplayer)

Pick the mode in the MODE dropdown (left of plane and speed), then press PLAY or Enter.

| Mode | Goal |
|------|------|
| **Race** | Fly through 40 rings along a canyon track against the clock. |
| **Open World** | Free flight over a 6 × 6 km city. Hunt the NPC planes. |
| **Survival** | The 8 NPC planes hunt you. They get 10 % faster every minute. Survive as long as you can. |
| **Elimination Race** | Race 1–7 bots (easy, normal or hard) along a new, randomly generated track (city, countryside, canyon, cave). After 20 s the last one is out, then every 10 s. Be the last one left. |

**Speed classes** (like 50cc / 100cc / 150cc): **Subsonic**, **Transonic** (× 1.4) and
**Supersonic** (× 1.8) make every plane faster in every mode: yours, the other players' and all
NPCs. Steering and weapons stay the same, so turns get wider: at Supersonic a 90° corner in the
city hardly works without the air brake. Pick it in the Singleplayer menu (dropdown next to the plane, or **C**); in multiplayer the
host picks it in the lobby. Survival keeps a best time per class.

## Controls

Pick the controls in the menu (Settings, bottom left; hover over the dropdown to see the keys).
Only the keys of the chosen controls work in flight. The picture of them is shown for 5 s when a
flight starts.

| Controls | Steer | Boost | Fire | Air brake |
|----------|-------|-------|------|-----------|
| WASD (default) | W A S D | Shift | left click | right click |
| Arrow-Keys | arrow keys | Space | C | Ctrl |
| Mouse | point the cursor where you want to fly | Shift | left click | right click |

**Invert up / down** (Settings, on by default) works for all controls: on = W / Up / cursor above
the middle pulls the nose down, like a flight stick; off = it lifts the nose.

With Mouse controls the plane turns toward the cursor, and the cursor moves back to the middle as
the plane gets there. The cursor stays inside the window during a flight. The first Esc frees it
(the plane flies straight, click to steer again), the second Esc goes back to the menu. When the
mouse stops moving, the cursor slowly glides back to the middle (straight flight).

| Action | Keys |
|--------|------|
| Switch plane (menu) | A / D |
| Speed class (Singleplayer menu) | dropdown |
| Sound (menu, bottom left) | Wind / Guns / Effects / Music: on / off + volume |
| Back to menu | Esc |
| Ranking (Dogfight) | hold Tab |
| Back to main menu (in a menu) | Esc |

## Planes

| Plane | Cruise | Boost | Weapon |
|-------|--------|-------|--------|
| Arrow | 540 km/h | 1224 km/h | machine gun |
| Twin | 450 km/h | 1368 km/h | double machine gun |
| Stingray | 648 km/h | 1044 km/h | heat-seeking rockets (lock-on) |
| Halo | 630 km/h | 1404 km/h | laser (450 m, overheats) |

You start with the **Arrow**. Unlock the others in any order:

| Plane | How to unlock |
|-------|---------------|
| Twin | Finish a Race |
| Stingray | Survive 2:00 in Survival |
| Halo | All 40 rings in a Race at Supersonic |

Once you have all four, every plane has a **gold version** to earn, flown in that plane:

| Gold plane | Challenge |
|------------|-----------|
| Gold Arrow | All 40 rings at Supersonic, without a crash, in under 35 s |
| Gold Twin | Survive 4:00 in Survival at Transonic or faster |
| Gold Stingray | 8 kills within the first 2:00 of an Open World flight |
| Gold Halo | Survive 3:00 in Survival without a health pack |

In **Multiplayer** all four planes are free from the start; the gold versions have to be earned
in Singleplayer.

## Features

- **Speed feel:** FOV kick, speed lines, camera shake, wind sound, close objects rushing past.
- **Free flight:** loops, auto-level when you let go, boost with a 3 s lockout when the
  bar runs empty, air brake for lining up shots.
- **Weapons:** aim assist for guns and laser (the crosshair slides onto targets, your plane
  keeps its course), lock-on rockets. Machine guns and laser overheat. Every kill fills your
  boost bar.
- **The city:** districts with streets at different angles, buildings rising toward a
  "Times Square" centre with glowing billboards, sky bridges you can fly under, twin towers
  with a 50 m gap to thread, and a glowing world border: outside a wall you have 3 seconds to
  fly back before your plane explodes.
- **Ceiling (every mode, 450 m):** fly above it and your engine stalls: no thrust, no steering,
  the plane noses down and glides back until the engine starts again 30 m below.
- **Pickups:** 8 boost packs (blue, in narrow streets) in Open World and Survival;
  4 health packs (green, in the corners) in Survival.
- **Survival:** hunters dodge buildings, fire guns, homing rockets (faster than your boost,
  so you have to out-turn them) and lasers. Off-screen threats are shown with edge arrows.
  Best time is saved.

## Tech

- [Three.js](https://threejs.org) r170, bundled in `lib/` (no npm). MIT License, see
  [lib/THREE-LICENSE.txt](lib/THREE-LICENSE.txt).
- [PeerJS](https://peerjs.com) 1.5.5 for multiplayer connections, also bundled. MIT License, see
  [lib/PEERJS-LICENSE.txt](lib/PEERJS-LICENSE.txt).
- Plain ES modules in `src/`, all tuning values in `src/config.js`.
- Project rules and full details for development: [CLAUDE.md](CLAUDE.md).

## Credits

- Flight music: "Fast fight / battle music" by Ville Nousiainen
  ([soundcloud.com/mutkanto](https://soundcloud.com/mutkanto)), looped by XCVG
  ([xcvgsystems.com](https://xcvgsystems.com)), from
  [OpenGameArt](https://opengameart.org/content/fast-fight-battle-music-looped). CC0 (public domain).
- Menu music: "Hyperflight Racing" by cynicmusic ([cynicmusic.com](http://cynicmusic.com),
  [pixelsphere.org](http://pixelsphere.org)), from
  [OpenGameArt](https://opengameart.org/content/hyperflight-racing). CC0 (public domain).

Details: [music/CREDITS.txt](music/CREDITS.txt).
