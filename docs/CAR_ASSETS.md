# Car assets

A car is one GLB plus one entry in `src/vehicle/carCatalog.ts`. Nothing about it can affect performance.

**Rights.** Only use models we made or hold a commercial licence for. A licence for the mesh does not cover a real manufacturer's name, badge or recognisable design, so avoid real cars. The four cars are original, built by the scripts in `tools/blender`. A quick web search found no car brand called Marenza, Tessaro or Astrel, but that is not a trademark check: do one before a commercial release.

## Requirements

- Metres, +Y up, **+Z forward**, origin on the ground midway between the axles.
- Dimensions must match `VehicleSpec`: wheelbase 2.72, wheel radius 0.35, body about 2.0 wide and 4.5 long.
- Nodes: `hub_FL`, `hub_FR`, `hub_RL`, `hub_RR` at wheel centres, each with a child `wheel_XX` (spins about X). Calipers go under the hub so they steer but do not spin.
- Material names, which the game replaces with its own shaders: `paint glass gloss matte carbon rim tyre disc caliper chrome light_front light_rear`. Any other name stops loading with an error.
- Vertex colours hold ambient occlusion. White if unused; without the attribute the parts render black.
- Budget: 55k triangles, 500 KB after `meshopt`. Opponents use `<car>.light.glb`, about 11k triangles, which the build script makes automatically; list it as `lightModel`.

## Adding a car

1. Copy the closest script in `tools/blender`. `carkit.py` does the body, canopy, wheels (four designs in `WHEELS`), mirrors, wing and assembly.
2. Build it, then add it to `carCatalog.ts` with paints, flame points and a `voice` (`v12`, `v8`, `race`, `electric`).
3. Give it to an opponent in `roster.ts`. `tests/cars.test.ts` checks the model.

Large dark panels must be cut into the body, not laid on top: thin overlays break up in the simplified opponent model.

## Building

`npm run build:cars -- solenne`, about 20 s. `tools/blender/carkit.py` has the shared helpers. Preview without exporting:

```
blender -b --factory-startup -P tools/blender/solenne.py -- --render out_dir
```
