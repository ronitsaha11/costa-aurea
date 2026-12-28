import { Vector3 } from 'three';
import { AutoDriver } from '../ai/AutoDriver';
import type { Renderer } from '../fx/Renderer';
import type { Game } from '../game/Game';
import type { Track } from '../track/Track';
import type { VehicleControls } from '../vehicle/VehicleControls';

/** Console helpers for development. Only imported when import.meta.env.DEV, so never shipped. */
export function installDebug(game: Game, renderer: Renderer, track: Track) {
  /** Drop the car at lap distance `s`, let the autopilot drive `frames`, then freeze for inspection. */
  const shot = (s: number, speed = 55, lateral = 0, frames = 30, force: Partial<VehicleControls> = {}) => {
    game.start();
    const driver = new AutoDriver(track, 0.8, lateral);
    game.override = (car) => Object.assign(driver.update(car), force);
    game.car.placeAt(s, lateral, speed);
    game.laps.reset(s);
    game.camera.snap(game.car);
    for (let i = 0; i < frames; i++) game.frame(1 / 60);
    game.state = 'paused';
    const { calls, triangles } = renderer.gl.info.render;
    return { s: Math.round(game.car.projection.s), kmh: Math.round(game.car.speed * 3.6), calls, triangles };
  };
  /** Like `shot`, but leaves the last moving frame on the canvas, motion blur and all. Call `go()` to carry on. */
  const hold = (...args: Parameters<typeof shot>) => {
    go();
    const info = shot(...args), then = game.state;
    game.state = 'driving';
    game.frame(1 / 60);
    game.state = then;
    game.frame = () => {};
    return info;
  };
  /** A still from anywhere: eye and target in world metres. Call after `hold`. */
  const look = (eye: [number, number, number], target: [number, number, number], fov = 50) => {
    const { camera } = game.camera, { world, view, rivals } = game['parts'];
    camera.position.set(...eye); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(...target); camera.updateMatrixWorld();
    const focus = camera.position.clone().set(...target), ahead = focus.clone().sub(camera.position).normalize();
    for (let i = 0; i < 4; i++) { world.atmosphere.shadows.update(focus, ahead); renderer.render(1 / 60, [view.root, ...rivals.movers]); }
  };
  /** The same in track terms: lap distance, metres to the right of the centre line, metres above the road. */
  const spot = (eye: [number, number, number], target: [number, number, number], fov = 50) => {
    const at = ([s, lateral, up]: [number, number, number]): [number, number, number] => { const p = track.pointAt(s, lateral, new Vector3()); return [p.x, p.y + up, p.z]; };
    look(at(eye), at(target), fov);
  };
  const go = () => { delete (game as { frame?: unknown }).frame; };
  /** True frame cost including the GPU, by forcing a sync after every frame. */
  const bench = (frames = 24) => {
    go();
    const gl = renderer.gl.getContext(), px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const result: Record<string, string> = { buffer: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}` };
    for (const [name, s] of [['start', track.startS - 80], ['tunnel', track.controlS[12] - 90], ['city', track.controlS[24] + 20]] as const) {
      const info = shot(s, 55, 0, 3);
      game.state = 'driving';
      sync();
      let cpu = 0;
      const t = performance.now();
      for (let i = 0; i < frames; i++) { const a = performance.now(); game.frame(1 / 60); cpu += performance.now() - a; sync(); }
      result[name] = `${((performance.now() - t) / frames).toFixed(1)}ms (cpu ${(cpu / frames).toFixed(1)}) ${info.calls} calls ${(info.triangles / 1000).toFixed(0)}k tris`;
      game.state = 'paused';
    }
    return result;
  };
  /** Frame cost in the thick of a race, with and without the opponents drawn. */
  const benchRace = (seconds = 6, frames = 24) => {
    go();
    const gl = renderer.gl.getContext(), px = new Uint8Array(4), draw = renderer.render;
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    game.start('race');
    const driver = new AutoDriver(track, 0.42, 0);
    game.override = (car) => driver.update(car);
    renderer.render = () => {};
    while (game.race.clock < seconds) game.frame(1 / 60);
    renderer.render = draw;
    const cars = game.race.racers.slice(1), result: Record<string, string> = { buffer: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}` };
    for (const [name, list] of [['alone', []], ['with rivals', cars], ['alone again', []], ['with rivals again', cars]] as const) {
      game['parts'].rivals.show([...list]);
      game.frame(1 / 60); sync();
      const t = performance.now();
      for (let i = 0; i < frames; i++) { game.frame(1 / 60); sync(); }
      const { calls, triangles } = renderer.gl.info.render;
      result[name] = `${((performance.now() - t) / frames).toFixed(1)}ms ${calls} calls ${(triangles / 1000).toFixed(0)}k tris`;
    }
    game.state = 'paused';
    return result;
  };
  Object.assign(window, { game, renderer, track, AutoDriver, shot, hold, look, spot, go, bench, benchRace });
}
