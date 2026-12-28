# Costa Aurea (working title)

Arcade luxury-car racing for the browser. Three.js, TypeScript, Vite, Rapier physics.

```
npm install
npm run dev               # play locally
npm run host              # build, then serve the game and its race rooms to your network
npm test                  # headless driving, collision, full-race and resolution tests
npm run build             # dist/             standalone
npm run build:crazygames  # dist-crazygames/  with the CrazyGames SDK
npm run build:poki        # dist-poki/        with the Poki SDK
npm run build:cars        # rebuild car GLBs from tools/blender (needs Blender; set BLENDER if not found)
```

| Control | Desktop | Gamepad | Touch |
|---|---|---|---|
| Steer | A/D, Left/Right | Left stick | Slider, left thumb |
| Accelerate / brake, reverse | W/S, Up/Down | Triggers | Gas / Brake |
| Drift | Space while steering | A | Drift |
| Nitro | Shift (or E) | X / RB | Nitro |
| Pause / reset / mute | Esc or P / R / M | Start | Pause button |

Race seven opponents over three laps, or pick Free drive to practise. Drifting refills nitro. Settings has volumes, graphics quality, units and optional driving help. Add `?quality=high`, `medium` or `low` to the URL to override automatic detection; every level shows all effects, computed more or less finely.

## Racing friends

**With friends** in the main menu creates a room with a five-letter code. Up to eight players join with the code or the invite link; the host starts the race. Everybody must open the game from the same server.

- **Same Wi-Fi:** run `npm run host` and share the "same network" address it prints. Windows asks once whether Node may use the network; allow private networks.
- **Over the internet:** `render.yaml` describes the server for [render.com](https://render.com), whose free plan is enough for a few rooms. There: New > Blueprint, choose this repository, Deploy. Every push to `main` updates it. The free plan sleeps after 15 minutes without players, takes about a minute to wake, and includes 5 GB of downloads a month (a first visit is at most 3 MB). Any other host works if it runs Node 22.18 or newer and allows WebSockets: build with `npm ci --include=dev && npm run build && npm run compress`, start with `npm start`. Run one copy only: rooms live in its memory.
- **Portals:** set `VITE_ROOMS_URL=wss://your-server/rooms` when building. Without it, portal builds hide the button.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/CAR_ASSETS.md](docs/CAR_ASSETS.md).
