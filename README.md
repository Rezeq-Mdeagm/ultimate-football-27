# Ultimate Football 27

A 3D football match simulation that runs in the browser, with a dedicated authoritative server for online play.

    npm install
    npm start          # http://localhost:2727
    npm test           # physics, laws of the game, full matches, multiplayer

Node 20 or newer. Friends on the same network open `http://<your-ip>:2727`. For play over the internet, put the server on any Node host with WebSocket support behind HTTPS. `PORT` sets the port.

## Why not Unreal Engine 5

UE5 needs a licensed editor install, a GPU, and authored character, animation and stadium assets. None of those were available where this was built. This version uses Three.js (WebGL) with generated assets instead. It is a real playable match, but it does not reach the visual quality of a AAA console game: players are procedurally modelled and animated, with no motion capture, facial scans, cloth simulation or licensed likenesses.

The simulation is separate from rendering, so the rules, physics and AI can be ported to a UE5 C++ module using the tests as the specification.

## Structure

| Path | Role |
|---|---|
| `public/shared/ball.js` | Flight, spin, bounce, woodwork, net, launch solvers |
| `public/shared/match.js` | Rules, restarts, kicks, tackles, ball contact, movement |
| `public/shared/ai.js` | Team shape, pressing, runs, on-ball choices, keepers, adaptation |
| `public/shared/teams.js` | Squads, attributes, kits, formations |
| `public/shared/snapshot.js` | Compact state used by renderer, replays and network |
| `public/js/render/` | Stadium, players, animation, cameras |
| `public/js/net/` | Local and online sessions, interpolation, prediction |
| `public/js/` | Menus, HUD, input, sound, commentary |
| `server/server.js` | Rooms, matchmaking, guest accounts, 60 Hz authoritative match |
| `tools/` | `simulate.mjs` (AI v AI statistics), `bot.mjs` (difficulty check) |

## Online model

Clients send inputs only. The server simulates at 60 Hz and sends 12 to 30 snapshots a second depending on measured latency. Clients interpolate behind an adaptive buffer and predict their own player. Actions are numbered and resent, so a lost packet does not lose a shot. A dropped player has 45 seconds to return.

The hosted-page version has no server: the room creator's browser runs the match. That host could cheat, and the match ends if they leave.

## Not implemented

Extra time and shoot-outs, referee advantage, injuries, handball, manual goalkeeper control, password accounts, ranked matchmaking, career modes, more than two human players.
