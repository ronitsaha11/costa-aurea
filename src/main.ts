import './ui/styles.css';
import { SoundBank } from './audio/SoundBank';
import { type Quality, QUALITY } from './fx/quality';
import { Renderer } from './fx/Renderer';
import { loadSettings } from './core/settings';
import { Surroundings } from './fx/Surroundings';
import { storage } from './core/storage';
import { Game } from './game/Game';
import { RIVALS } from './game/roster';
import { initPhysics, PhysicsWorld } from './physics/PhysicsWorld';
import { createPlatform } from './platform/Platform';
import { Track } from './track/Track';
import { costaAurea } from './track/tracks/costaAurea';
import { CARS, findCar } from './vehicle/carCatalog';
import { CarLibrary } from './vehicle/CarLibrary';
import { RivalField } from './vehicle/RivalViews';
import { VEHICLE_SPEC } from './vehicle/VehicleSpec';
import { Showroom } from './world/Showroom';
import { buildWorld } from './world/World';

const params = new URLSearchParams(location.search);

/** Integrated graphics report plenty of CPU cores, so ask WebGL what is really drawing. */
function hasDiscreteGpu() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /nvidia|geforce|rtx|radeon (rx|pro)|\barc\b|apple m\d/i.test(name);
}

function chooseQuality(): Quality {
  const forced = params.get('quality') ?? loadSettings().graphics;
  if (forced in QUALITY) return QUALITY[forced as Quality['name']];
  const cores = navigator.hardwareConcurrency ?? 4, memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  const handheld = matchMedia('(pointer: coarse)').matches;
  if (handheld || memory <= 4 || cores <= 4) return QUALITY.low;
  return hasDiscreteGpu() ? QUALITY.high : QUALITY.medium;
}

async function boot() {
  const screen = document.getElementById('boot')!, bar = screen.querySelector('i')!;
  const show = (f: number) => (bar.style.width = `${Math.round(f * 100)}%`);
  // Yield so the bar can paint. A timer, not rAF: loading must also progress in a background tab.
  const breathe = () => new Promise<void>((r) => setTimeout(r));
  try {
    show(0.05);
    const platform = await createPlatform();
    const quality = chooseQuality();
    const renderer = new Renderer(document.getElementById('view') as HTMLCanvasElement, quality);
    const fonts = Promise.all(['italic 700 40px "Saira Variable"', '700 40px "Saira Variable"'].map((f) => document.fonts.load(f))).catch(() => {});
    const surroundings = new Surroundings(renderer.gl, quality.reflections.size, quality.reflections.every, quality.reflections.far);
    const library = new CarLibrary(surroundings), chosen = findCar(storage.get('car', CARS[0].id));
    const carReady = library.get(chosen), sounds = new SoundBank();
    sounds.prepare(chosen.voice, CARS.map((c) => c.voice));
    await Promise.all([initPhysics(), fonts]);
    show(0.25);
    const track = new Track(costaAurea);
    const physics = new PhysicsWorld(VEHICLE_SPEC.gravity);
    physics.addBarriers(track);
    const world = await buildWorld(track, renderer.gl, quality, surroundings, async (f) => { show(0.25 + f * 0.5); await breathe(); });
    const view = await carReady, rivals = await RivalField.load(RIVALS.length, world.scene, world.noise, surroundings);
    const showroom = new Showroom(renderer.gl, quality);
    show(0.85);
    await breathe();
    const game = new Game({ renderer, world, track, physics, view, library, rivals, showroom, sounds, surroundings, platform, ui: document.getElementById('ui')! });
    // Compile every shader now, behind the loading screen, instead of hitching mid-corner.
    await renderer.gl.compileAsync(world.scene, game.camera.camera);
    game.warmUp();
    show(1);
    platform.loadingFinished();
    game.run();
    // An invite link opens the room page with the code filled in.
    if (params.has('room')) game.openInvite(params.get('room')!);
    screen.style.opacity = '0';
    setTimeout(() => screen.remove(), 650);
    setTimeout(() => void library.preload(), 1500);
    if (import.meta.env.DEV) (await import('./dev/debug')).installDebug(game, renderer, track);
  } catch (error) {
    console.error(error);
    const p = document.createElement('p');
    p.textContent = 'The game could not start. It needs WebGL 2: try updating your browser or turning on hardware acceleration.';
    screen.append(p);
  }
}
void boot();
