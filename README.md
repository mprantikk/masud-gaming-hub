<p align="right"><a href="https://mprantikk.github.io/"><img src=".github/mp-signature.svg" alt="Masud Parvej signature logo" height="48"></a></p>

# Masud Gaming Hub 🎲

A small multiplayer game portal for friends and family. It is one static web page on **GitHub Pages**: no server to run, no database, no account, nothing to install.

**Play:** https://mprantikk.github.io/masud-gaming-hub/

**Games:** Ludo (Classic, Quick, 2v2 Team), Chess, Twenty-Nine (29), Monopoly-style Business, live Table Tennis (1 vs 1, 2 vs 2) and a Car Race (2 to 4 drivers plus robot cars).

## How it works

- Each player picks a name and an emoji avatar. The app remembers them on that device.
- The player who creates a match is its **host**: the match runs in the host's browser and is saved on the host's device.
- Friends open the match link and connect **peer-to-peer** to the host's browser (WebRTC, through the free public [PeerJS](https://peerjs.com) connection service).
- The host has to keep Masud Gaming Hub open (in any screen of the app) while friends play. If the host reloads, the match continues from where it was.
- Robot matches need nobody else and work on one device.

## Features

- Share a match link (WhatsApp, Messenger...); open seats are taken by whoever opens it
- Ludo: pairs ("jora"), safe stars, bonus rolls for kicks and reaching home, three sixes in a row do not count, strict pair rule, per-player board orientation, robot opponents
- Chess with optional move hints (off by default) and a robot opponent
- Twenty-Nine (4 players, 2v2) and Monopoly-style Business
- Table Tennis, played live: 1 vs 1 or 2 vs 2 doubles, 1 game or best of 3 / 5, robots for empty seats (Easy, Medium or Hard). Each player sees the table from their own end; drag (or use the arrow keys) to move the paddle, tap to serve. How you move the paddle as you hit makes the shot: swipe towards the net for a topspin drive (a smash on a high ball), pull back for a chop with backspin, hold still to block, swipe sideways for sidespin; a ball on your left is played as a backhand. Spin bends the flight and the bounce, and spin you do not answer throws your return off (a chop you just block drops into the net). Serves take spin from the swipe too. Partners take turns in doubles. A player who stops moving for 8 seconds gets a robot until they move again
- Car Race: drive a silver Toyota Axio Hybrid on Dhaka Expressway, Hatirjheel Night or Marine Drive Sunset; race friends over a link (2 to 4 drivers) or robot drivers, with tilt or touch steering, pedals, a horn and hybrid e-Boost
- Optional "bet" note (just text, no money)
- Match creator can let a robot play for a player who is not moving
- Fast mode for shorter animations.

## Project layout

```
src/app.html          the page and the app (UI)
src/engine/core.js    game engine: players, rooms, Ludo, Chess, storage
src/engine/games.js   game engine: Twenty-Nine and Monopoly
src/platform.js       browser storage for the engine (localStorage)
src/net.js            peer-to-peer: sends each call to this device or to the match host, plus a live channel for table tennis
src/tt.js             table tennis physics and rally rules (shared by the host and the guests)
tools/build.js        builds docs/index.html (one file, PeerJS inlined)
docs/index.html       the built site that GitHub Pages serves (do not edit by hand)
tests/                Node tests for the engine and the build; tests/e2e has 2-browser tests (Ludo, table tennis)
```

## Develop

```bash
npm install
npm run build      # after any change in src/: rebuilds docs/index.html
npm test           # engine rules + checks that docs/index.html is up to date
npm run e2e        # two real browsers play over a local PeerJS server (needs Playwright + Chromium)
```

To try it locally, serve `docs/` (for example `npm run serve`) and open http://localhost:8080.

## Publish on GitHub Pages

1. Commit `docs/index.html` after `npm run build`.
2. GitHub repo → **Settings → Pages** → *Deploy from a branch* → pick the branch and the `/docs` folder → **Save**.
3. The site updates a minute or two after each push.

## Notes and limits

- The connection service (PeerJS cloud) only introduces the browsers; game data goes directly between them, or through PeerJS's free relay when a network blocks direct connections. It is a free public service, so it can occasionally be slow or down.
- Each device keeps its own data: matches it hosted, names of friends who joined, and its leaderboard. Clearing the browser's site data removes them.
- Open the app in one tab only on each device (the second tab cannot host matches).
- Table tennis runs in the host's browser: the host has to stay on the match screen while it is played (if the host switches away, the game pauses for everyone). Each player decides their own hits on their own device, so a shot never waits for the network; on a slow connection the other players' paddles and the ball can jump a little.

## License

MIT, see `LICENSE`. PeerJS is MIT licensed.
