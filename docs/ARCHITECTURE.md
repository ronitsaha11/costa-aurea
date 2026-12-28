# Architecture

## Principles

1. **One performance definition.** `vehicle/VehicleSpec.ts` drives every car. `vehicle/carCatalog.ts` holds looks only and has no field for performance.
2. **Simulation does not know about rendering.** `track/Track`, `physics`, `vehicle/Vehicle`, `ai`, `game/LapTracker` and `game/Race` run headless in Node, which is how driving is tested.
3. **Track space is the shared language.** `Track` converts between world positions and (distance along, distance across). Physics, AI, laps, respawns, road mesh, kerbs, scenery and minimap all use it, so they cannot disagree.
4. **Drivers only produce `VehicleControls`.** Keyboard, touch, gamepad, `RaceDriver` and `AutoDriver` are interchangeable. AI opponents use the same car and the same controls.
5. **Portals live behind `platform/Platform.ts`.** The build mode picks the SDK, so a Poki build contains no CrazyGames code and vice versa.

## Layout

| Folder | Role |
|---|---|
| `track/` | Track data (`tracks/*.ts`) and geometry queries |
| `physics/` | Rapier world, barriers, 120 Hz fixed step |
| `vehicle/` | Spec, simulation, visuals, gear/rev model, car catalogue |
| `ai/` | `RacingLine` (smoothest path), `RaceDriver` (opponents), `AutoDriver` (simple test driver), `DrivingHelp` (player's optional pedal help) |
| `game/` | State machine and frame loop (`Game`), race rules (`Race`), the field (`roster`), lap timing |
| `world/` | Atmosphere, landscape, road and its `roadSurface`, sea, props, `city` and `town`, `facade`, `surfaces`, `roadside`, `foliage`, `life` (people, flags, gulls, balloons), garage |
| `fx/` | Rendering pipeline, quality levels, adaptive resolution, and one file per effect (see Graphics) |
| `audio/` | Sound recipes (`engineSound`, `samples`, `instruments`, `score`), `SoundBank`, and `GameAudio`, which plays them |
| `net/` | `protocol` (messages, shared with the server), `Room` (connection and shared clock), `RemoteCar` (a friend's car between two pieces of news) |
| `server/` (beside `src/`) | `rooms` (codes, hosts, start and end of a race), `socket` (WebSocket), `attach` (adds rooms to a web server), `serve` (`npm run host`) |
| `camera/ input/ ui/ platform/ core/` | As named; `core/settings.ts` holds the player's settings |
| `dev/` | `shot()`, `hold()`, `look()` and `bench()` console helpers, never shipped |

## Decisions worth knowing

- **The road is not a physics collider.** Cars sample its height analytically. That is exact, allocation-free, and has no triangle seams to trip over at 350 km/h. Rapier handles rigid bodies and contacts.
- **Handling is two force-limited controllers** (sideways grip, yaw rate) on a real rigid body with spring suspension. While drifting, steering sets the path and the slide angle separately, which is what keeps drifts controllable.
- **Steering is tuned for on/off keys.** Grip grows with speed (`gripAt`), the nose lines up with the road when steering is released, the car follows part of each bend, a held key settles at an angle instead of swinging the nose ever further, drifts lean towards the road's direction, and steering away from a barrier frees the tail. All of it lives in `VEHICLE_SPEC`, so it is identical for every car. `tests/KeyboardDriver.ts` imitates a casual player (digital keys, reaction delay); judge handling changes with it, because the autopilot steers too well to notice a car that is hard to drive.
- **`Race` owns the rules and has no idea it is being drawn.** It steps all cars, scores laps, ranks and reports events. Tests run whole races in seconds. Free drive is a race with no rivals and endless laps.
- **Opponents are paced by effort, never by the car.** Effort (0 to 1) sets how late a driver brakes, how much grip it uses and its top speed. It drops when that driver is far ahead of the player and rises when behind. Tune with `skill` in `roster.ts` and `BAND`, `EASE`, `PUSH` in `Race.ts`; alone on track, effort 0 laps in about 92 s, 0.3 in 66 s, 0.6 in 55 s and 1 in 52 s.
- **Opponents are instanced** (`RivalField`, one group per car model): light models with their materials folded into five. Which driver has which car is set in `roster.ts`.
- **The garage is its own scene** (`world/Showroom`). `renderer.scene` picks which scene is drawn, and the player's `CarView` moves between them. `CarLibrary` downloads each full model once. Changing car swaps the view, flames and engine sound; the simulated `Vehicle` is never touched.
- **Almost everything visual is generated at load**: sky, reflections, surface detail, banners, scenery. The only art downloads are the cars.
- **Reflections are a baked sky map with nearby scenery on top.** `Surroundings` redraws one side of a small cube around the player's car at a time, and the shader slides older sides along by the distance driven. All cars, puddles and fountains read it. Anything on the `SMALL` layer (people, grass) is left out of the cube, so every camera that should show it must enable that layer.
- **All sound is computed, none is recorded.** `render.ts` turns a sound's name into samples, in a worker where possible. Engines are loops at five rev ranges, coasting and pulling, blended live. To use a recording later, return it from `SoundBank` under the same name. If sound cannot start, the game runs silently.
- **Driving help works the pedals only.** It never adds grip or speed, so cars stay identical.
- **Wind is one shared value** (`wind` in `foliage.ts`). Plants, flags and crowds move in the vertex shader and cost nothing on the CPU.
- **Frame rates measured in a hidden browser tab are meaningless.** Use `bench()`, or `benchRace()` for traffic; both wait for the GPU.

## Racing friends

- **Every computer drives its own car.** It sends the car's state 20 times a second and the server passes it on. The server has no physics; it keeps codes, hosts, the start time and the end of the race. Players are trusted with their own finish time, which is fine among friends but not for a public ranking.
- **One clock.** `Room` measures the server's clock, and `Race.keepTime` follows it. The green light and all finish times use it.
- **Friends are shown where they are now, not where they were.** `RemoteCar` carries the last news forward along the curve. `Vehicle.follow` steers a real, solid body there, so contact works on both screens. No news for 1.2 s makes a car a ghost that can be driven through.
- **A race with friends never pauses.** The menu opens over it and the car coasts. After the first finisher the others have 60 s (`CLOSING` in `rooms.ts`).
- **The server has no dependencies** and runs as TypeScript directly in Node, so files in `server/` and `net/protocol.ts` need `.ts` in their imports and only type syntax that can be erased.
- `tests/online.test.ts` runs several races joined by a slow, uneven connection; `tests/rooms.test.ts` talks to a real server.

## Graphics

`fx/Renderer.ts` draws the scene once into an HDR target, then: velocity of moving cars, hot air, light and smoke in the air, bloom, and a final pass that bends, blurs and tone-maps. `fx/quality.ts` sets how finely each effect is computed. **Every level has every effect**: lower a number there rather than switching something off.

| Technique | Where | How |
|---|---|---|
| Procedural modelling | `world/town.ts`, `props.ts`, `foliage.ts`; `tools/blender` for the cars | Geometry from code, instanced per map cell |
| Clearcoat flakes | `fx/flakePaint.ts` | Mirrors tilted at random in the car's own space, under a clear layer |
| Dynamic reflections | `fx/Surroundings.ts` | Cube map around the player, one side at a time, corrected for parallax |
| Parallax occlusion | `world/roadSurface.ts`, `RoadMesh.ts` | Ray search through a depth map, with self-shadowing |
| Leaf translucency | `translucent()` in `foliage.ts` | Sunlight through thin leaves, strongest looking at the sun |
| Cascaded shadows | `fx/Cascades.ts` | Three maps (two at low), snapped to texels, blended |
| Ripples | `fx/Ripples.ts` | Wave equation on the GPU; wheels and fountain jets disturb it |
| Volumetric smoke | `fx/SmokeVolume.ts`, `Volumetrics.ts` | Puffs summed into a 3D texture, then ray-marched with sunlight |
| Heat haze | `fx/HeatHaze.ts` | A buffer of offsets that the final pass uses to bend the picture |
| God rays | `fx/Volumetrics.ts` | Ray-march through the sun's shadow maps |
| Motion blur | `fx/ObjectVelocity.ts`, `Renderer.ts` | Cars carry their own velocity; the rest blurs with the camera |

- **Add shader changes with `extend()`** (`fx/shaders.ts`). It chains, so a material can have flakes, reflections and more.
- **`Cascades` patches three.js shader chunks.** It stops with an error if a new three.js version changed that text.
- **Shadow casters are separate instanced meshes** (`SHADE_NEAR`, `SHADE_FAR` in `scatter.ts`), in smaller groups than what is seen. Without them the sharpest map, 28 m wide, redrew whole blocks.
- **`RoadSurface` is shared by the shader and the game**, so wheels splash exactly where water is drawn. Puddles do not change grip.
- **An effect that runs without errors may still draw nothing.** Heat haze did, because additive blending multiplied it by an alpha of zero. Render the same frame with and without the effect and compare pixels.
- **Compare frame times side by side.** A laptop's speed drifts by a third within minutes; only alternating runs of the old and the new version mean anything.

### How the map is made to look real

- **Surfaces** (`world/surfaces.ts`): rock, turf, gravel, plaster, cut stone, roof tiles and paving are height fields computed once on the graphics card into one texture array (slope, tone, height). `surfaceAt()` reads it. Nothing is downloaded.
- **Buildings** (`world/facade.ts`): walls are plain boxes. The shader spreads the windows evenly, sets them back into the wall, shades the glass with the edge of the opening, and follows the eye's ray into a room behind it. Balconies in `town.ts` use the same spread (`HOUSE_BAY`, `FLOOR`), so change both together.
- **City** (`world/city.ts`): a street front of apartment houses, then towers of three kinds behind it.
- **Landscape** (`landscapeMaterial` in `Terrain.ts`): rock is projected from the side it faces. The strip along the track also gets pavements and parking bays from its uv (metres from the wall, lap distance).
- **Cost**: plants more than 58 m from the road use a simpler shape, and `scatter({ reach })` leaves out small things that are too far away to see.

## Adding a track

Copy `track/tracks/costaAurea.ts`, edit the points, coast, sun and zones, and pass it to `Track` in `main.ts`. Run `npm test`: the autopilot lap test flags corners that cannot be driven cleanly.
`Ground.ts` still contains a few hills, a city plateau and a tunnel hillside specific to Costa Aurea; move those into the track definition when the second track is added.

## Portal requirements this design follows

Checked against the CrazyGames and Poki developer docs on 2026-12-28.

- CrazyGames: relative paths, at most 50 MB initial download (20 MB for the mobile homepage) and 1500 files. `gameplayStart`/`Stop` on play, pause and menus. Portal mute overrides the game's own.
- Poki: no external requests, `gameLoadingFinished`, Esc pauses, arrow keys and space do not scroll the page, works with ad blockers and without localStorage.
- `Platform.adBreak()` runs when leaving the results screen, with the game frozen and silent.
- Not yet tested inside the CrazyGames preview tool or the Poki Inspector; both need a developer account.
