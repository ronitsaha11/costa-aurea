import { DrivingHelp } from '../ai/DrivingHelp';
import { GameAudio, type HeardRival } from '../audio/GameAudio';
import type { SoundBank } from '../audio/SoundBank';
import { ChaseCamera } from '../camera/ChaseCamera';
import { clamp, damp, smoothstep } from '../core/math';
import { loadSettings, saveSettings } from '../core/settings';
import { storage } from '../core/storage';
import { CarEffects } from '../fx/CarEffects';
import type { Renderer } from '../fx/Renderer';
import type { Surroundings } from '../fx/Surroundings';
import { Input } from '../input/Input';
import { TouchControls } from '../input/TouchControls';
import { type ClientMessage, cleanCode, cleanName, type RoomInfo, STATE_RATE } from '../net/protocol';
import { packCar } from '../net/RemoteCar';
import { Room, type RoomEvents, roomsUrl } from '../net/Room';
import { FIXED_DT, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { Platform } from '../platform/Platform';
import type { Track } from '../track/Track';
import { createFriends } from '../ui/Friends';
import { Hud } from '../ui/Hud';
import { createGarage, createPause, createResults, createSettings, createTitle, ordinal } from '../ui/Menus';
import { type CarDefinition, CARS, type EngineVoice, findCar } from '../vehicle/carCatalog';
import type { CarLibrary } from '../vehicle/CarLibrary';
import type { CarView } from '../vehicle/CarView';
import { Drivetrain } from '../vehicle/Drivetrain';
import type { RivalField } from '../vehicle/RivalViews';
import type { Vehicle } from '../vehicle/Vehicle';
import { neutralControls, type VehicleControls } from '../vehicle/VehicleControls';
import { SMALL } from '../world/scatter';
import type { Showroom } from '../world/Showroom';
import type { World } from '../world/World';
import { formatTime } from './LapTracker';
import { Race, type RaceEvent } from './Race';
import { RIVALS } from './roster';

type State = 'title' | 'friends' | 'garage' | 'driving' | 'paused' | 'finished' | 'break';
type Mode = 'race' | 'free' | 'online';
const MAX_STEPS = 10;
/** Friends do not wait, so a slow computer catches up as far as it can. */
const MAX_STEPS_ONLINE = 30;
const TITLE_OFFSET = 330;
const RACE_LAPS = 3;
const COUNTDOWN = 4;
/** Seconds between crossing the line and the results table. */
const RESULTS_DELAY = 2.6;
const IDLE = neutralControls();

export interface GameParts { renderer: Renderer; world: World; track: Track; physics: PhysicsWorld; view: CarView; library: CarLibrary; rivals: RivalField; showroom: Showroom; sounds: SoundBank; surroundings: Surroundings; platform: Platform; ui: HTMLElement }

/** Wires the systems together and owns the frame loop and the title, friends, garage, driving, paused and finished states. */
export class Game {
  state: State = 'title';
  readonly race: Race;
  readonly input = new Input();
  readonly camera = new ChaseCamera();
  /** Replaces player input when set: attract mode, replays, automated play-tests. */
  override: ((car: Vehicle) => VehicleControls) | null = null;
  /** The car being driven. */
  view: CarView;
  private mode: Mode = 'race';
  private readonly drive = new Drivetrain();
  /** Gears and revs of the opponents, for their engine notes. */
  private readonly rivalDrives = new Map<Vehicle, Drivetrain>();
  private readonly audio: GameAudio;
  private readonly help: DrivingHelp;
  private settings = loadSettings();
  private readonly effects: CarEffects;
  private readonly hud: Hud;
  private readonly title: ReturnType<typeof createTitle>;
  private readonly garage: ReturnType<typeof createGarage>;
  /** The car being waited for in the garage. */
  private wanted = '';
  private readonly results: ReturnType<typeof createResults>;
  private readonly pauseMenu: ReturnType<typeof createPause>;
  private readonly settingsMenu: ReturnType<typeof createSettings>;
  private readonly friends: ReturnType<typeof createFriends>;
  /** The room this player shares with friends, from joining to leaving. */
  private room: Room | null = null;
  /** The race the room is in: its number, and when it starts in server time. */
  private heat = { number: 0, at: 0 };
  private sinceState = 0;
  private touch: TouchControls | null = null;
  private muted = storage.get('muted', false);
  private newBest = false;
  private sinceFinish = 0;
  private accumulator = 0;
  private last = 0;
  private aspect = 1;

  constructor(private readonly parts: GameParts) {
    const { track, physics, world, renderer, ui, platform } = parts;
    this.audio = new GameAudio(track, parts.sounds);
    this.help = new DrivingHelp(track);
    this.race = new Race(physics, track);
    this.race.onEvent = (e) => this.onRace(e);
    this.laps.best = storage.get<number | null>(`best.${track.def.id}`, null) ?? Infinity;
    this.effects = new CarEffects(world, track, renderer.quality.density);
    this.camera.camera.layers.enable(SMALL);
    renderer.attach(world.scene, this.camera.camera, world.air);

    this.hud = new Hud(track);
    this.title = createTitle({ race: () => this.start('race'), friends: roomsUrl() ? () => this.showFriends() : null, free: () => this.start('free'), garage: () => this.showGarage(), settings: () => this.settingsMenu.open(this.settings) });
    this.garage = createGarage(CARS, {
      car: (def) => void this.chooseCar(def),
      paint: (id) => this.choosePaint(id),
      turn: (dx, dy) => parts.showroom.turn(dx, dy),
      race: () => this.start('race'),
      back: () => this.leaveGarage(),
    });
    this.view = parts.view;
    this.useCar(parts.view);
    this.results = createResults({ again: () => { if (this.room) this.showFriends(); else void this.leaveResults(() => this.start('race')); }, quit: () => { this.leaveRoom(); void this.leaveResults(() => this.showTitle()); } });
    this.pauseMenu = createPause({
      resume: () => this.resume(), restart: () => this.start(this.mode === 'free' ? 'free' : 'race'), mute: () => this.toggleMute(), settings: () => this.settingsMenu.open(this.settings), quit: () => this.showTitle(),
    }, this.muted);
    this.settingsMenu = createSettings({
      change: (s) => { this.settings = s; saveSettings(s); this.applySettings(); },
      reload: () => location.reload(),
      close: () => this.closeSettings(),
    });
    this.friends = createFriends({
      create: (name) => this.enterRoom({ type: 'create', name: this.rename(name), ...this.look }),
      join: (name, code) => this.enterRoom({ type: 'join', code, name: this.rename(name), ...this.look }),
      start: () => this.room?.send({ type: 'start' }),
      garage: () => this.showGarage(),
      leave: () => { if (this.room?.info) { this.leaveRoom(); this.showFriends(''); } else this.showTitle(); },
    });
    ui.append(this.hud.root, this.results.root, this.pauseMenu.root, this.garage.root, this.title.root, this.friends.root, this.settingsMenu.root);

    this.input.onAction = (a) => {
      if (a === 'mute') this.pauseMenu.setMuted(this.toggleMute());
      else if (a === 'pause' && !this.settingsMenu.root.hidden) this.closeSettings();
      else if (a === 'pause') { if (this.state === 'garage') this.leaveGarage(); else if (this.state === 'friends') { if (!this.room?.info) this.showTitle(); } else if (this.state === 'driving') this.pause(); else if (this.state === 'paused') this.resume(); }
      else if (a === 'reset' && this.state === 'driving' && this.race.phase === 'racing') { this.car.respawn(); this.camera.snap(this.car); }
    };
    this.hud.onPause = () => this.pause();
    this.input.onFirstTouch = () => this.enableTouch();
    if (matchMedia('(pointer: coarse)').matches) this.enableTouch();
    this.audio.setMuted(this.muted);
    platform.onMuteChange((m) => this.audio.setPortalMuted(m));
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'driving' && !this.online) this.pause(); this.setSound(); });
    for (const type of ['pointerup', 'keydown']) addEventListener(type, () => this.state !== 'break' && this.audio.unlock());

    const resize = () => {
      this.aspect = innerWidth / Math.max(innerHeight, 1);
      renderer.resize(innerWidth, innerHeight);
    };
    addEventListener('resize', resize);
    resize();
    this.applySettings();
    this.showTitle();
  }

  get car() { return this.race.player.car; }
  get laps() { return this.race.player.laps; }
  /** In a race with friends, which goes on whatever this player does. */
  private get online() { return this.mode === 'online' && !!this.room; }
  /** The car stands on the seafront behind a menu. */
  private get posing() { return this.state === 'title' || this.state === 'friends'; }

  private enableTouch() {
    if (this.touch) return;
    this.touch = new TouchControls(this.input);
    this.parts.ui.classList.add('is-touch');
    this.parts.ui.insertBefore(this.touch.root, this.pauseMenu.root);
    this.refresh();
  }

  private refresh() {
    this.title.root.hidden = this.state !== 'title';
    this.friends.root.hidden = this.state !== 'friends';
    this.garage.root.hidden = this.state !== 'garage';
    for (const menu of [this.garage, this.pauseMenu, this.results]) menu.setOnline(!!this.room);
    this.pauseMenu.root.hidden = this.state !== 'paused';
    this.settingsMenu.root.hidden = true;
    this.results.root.hidden = true;
    this.hud.root.hidden = this.posing || this.state === 'garage' || this.state === 'break';
    if (this.touch) this.touch.root.hidden = this.state !== 'driving';
    this.setSound();
  }

  private setSound() {
    const { state, race } = this, driving = state === 'driving' || state === 'finished';
    // Silent while an advert plays and in a tab nobody is looking at.
    this.audio.setScene(state === 'break' || document.hidden ? 'silent' : driving ? 'drive' : state === 'paused' ? 'paused' : 'menu');
    if (this.posing || state === 'garage') this.audio.setMood('menu');
    else this.audio.setMood(race.racers.length > 1 && race.player.laps.lap >= race.laps ? 'final' : 'race');
  }

  private applySettings() {
    const { settings: s, help, camera } = this;
    this.audio.setVolume(s.music, s.effects);
    help.autoThrottle = s.autoThrottle; help.brakes = s.brakeHelp;
    camera.steadiness = s.shake ? 0 : 1;
    this.hud.units = s.units;
    this.parts.ui.classList.toggle('auto-gas', s.autoThrottle);
  }

  private closeSettings() {
    this.settingsMenu.root.hidden = true;
    const under = this.state === 'paused' ? this.pauseMenu.root : this.title.root;
    under.querySelector<HTMLElement>('[data-a="settings"]')!.focus({ preventScroll: true });
  }

  showTitle() {
    this.leaveRoom();
    this.pose('title');
  }

  /** The room if there is one, or else the page to create or join one. */
  showFriends(code?: string, problem = '') {
    this.pose('friends');
    if (this.room?.info) this.showRoom(this.room.info);
    else this.friends.showEntry({ name: storage.get('name', `Driver ${10 + Math.floor(Math.random() * 90)}`), code }, problem);
  }

  openInvite(code: string) { if (roomsUrl()) this.showFriends(cleanCode(code)); }

  private showRoom(info: RoomInfo) {
    const { name } = this.parts.platform;
    this.friends.showRoom(info, name === 'standalone' ? `${info.share ?? location.origin + location.pathname}?room=${info.code}` : null);
  }

  private leaveGarage() {
    if (this.room) this.showFriends(); else this.showTitle();
  }

  private rename(typed: string) {
    const name = cleanName(typed);
    storage.set('name', name);
    return name;
  }

  /** What friends see of this player's car. */
  private get look() {
    const { def } = this.view, id = this.paintOf(def);
    return { car: def.id, color: (def.paints.find((p) => p.id === id) ?? def.paints[0]).color };
  }

  private enterRoom(first: ClientMessage) {
    this.leaveRoom();
    this.audio.unlock();
    const code = first.type === 'join' ? first.code : undefined;
    const fail = (problem: string, again = code) => {
      this.leaveRoom();
      this.showFriends(again, problem);
    };
    this.room = new Room(roomsUrl()!, first, {
      room: (info) => this.onRoom(info),
      refused: (reason) => fail(reason === 'missing' ? 'There is no room with that code. Check it with your friend.' : reason === 'full' ? 'That room is full.' : 'The server is full. Try again in a few minutes.'),
      lost: () => {
        const was = this.room?.info?.code;
        fail(was ? 'The connection to the room was lost. Join again to carry on.' : 'Could not reach the race server. Check your connection and try again.', was ?? code);
      },
      start: (race) => {
        const me = this.room!.info!.you;
        if (!race.grid.some((p) => p.id === me)) return;
        this.mode = 'online';
        this.heat = { number: race.race, at: race.at };
        this.sinceState = 0;
        this.setUp(() => this.race.startOnline({ grid: race.grid, me, laps: race.laps, clock: this.sharedClock }));
        this.resume();
      },
      state: (id, car) => { if (this.online) this.race.hear(id, car); },
      finish: (id, time) => {
        const r = this.online && this.race.friendFinished(id, time);
        if (r && this.state === 'driving') this.hud.notify(`${r.name} finished`, formatTime(time));
      },
      closing: (seconds) => { if (this.online && this.race.player.finish === null) this.hud.notify(`${this.race.order[0].name} won`, `${seconds} seconds left to finish`); },
      over: () => {
        if (!this.online) return;
        this.race.closed = true;
        if (this.race.player.finish === null && (this.state === 'driving' || this.state === 'paused')) this.endDriving('Out of time');
      },
    } satisfies RoomEvents);
  }

  private onRoom(info: RoomInfo) {
    if (this.mode === 'online') {
      const left = this.race.keep(info.players.map((p) => p.id));
      if (left.length) this.showRivals();
      if (left.length && this.state === 'driving') this.hud.notify(`${left[0].name} left the race`);
    }
    if (this.state === 'friends') this.showRoom(info);
  }

  private leaveRoom() {
    this.room?.leave();
    this.room = null;
    if (this.mode === 'online') this.mode = 'race';
  }

  /** Seconds since the green light, the same for every player in the room. */
  private get sharedClock() { return (this.room!.now - this.heat.at) / 1000; }

  private shareCar(dt: number) {
    this.sinceState += dt;
    if (this.sinceState < 1 / STATE_RATE) return;
    this.sinceState %= 1 / STATE_RATE;
    const { player, clock } = this.race;
    this.room!.send({ type: 'state', race: this.heat.number, car: packCar(player.car, clock, player.progress) });
  }

  private pose(state: 'title' | 'friends') {
    this.state = state;
    this.parts.platform.gameplayStop();
    this.setUp(() => this.race.start({ rivals: 0, laps: Infinity, countdown: 0 }));
    // Pose on the palm-lined seafront, past the grandstand.
    this.car.placeAt(this.parts.track.startS + TITLE_OFFSET, 0);
    this.refresh();
  }

  showGarage() {
    this.state = 'garage';
    this.effects.rest();
    this.parts.showroom.show(this.view, 0.5);
    this.garage.setCar(this.view.def, this.paintOf(this.view.def));
    this.refresh();
  }

  private async chooseCar(def: CarDefinition) {
    this.wanted = def.id;
    if (def === this.view.def) { this.garage.setCar(def, this.paintOf(def)); return; }
    this.garage.setLoading(def);
    const view = await this.parts.library.get(def).catch((e) => { console.warn(e); return null; });
    // Another car was picked, or the garage was left, while this one was loading.
    if (this.wanted !== def.id || this.state !== 'garage') return;
    if (!view) { this.garage.setFailed(def, this.view.def); return; }
    this.useCar(view);
    storage.set('car', def.id);
    this.room?.send({ type: 'look', ...this.look });
    this.parts.showroom.show(view);
    this.garage.setCar(def, this.paintOf(def));
  }

  private choosePaint(id: string) {
    const { def } = this.view;
    storage.set(`paint.${def.id}`, id);
    this.view.setPaint(id);
    this.room?.send({ type: 'look', ...this.look });
    this.garage.setCar(def, id);
  }

  /** Remembered for each car. `paint` alone is from before there was a garage. */
  private paintOf(def: CarDefinition) {
    return storage.get(`paint.${def.id}`, def === CARS[0] ? storage.get('paint', def.paints[0].id) : def.paints[0].id);
  }

  /** Changes what the player's car looks and sounds like. The car that is simulated stays the same. */
  private useCar(view: CarView) {
    this.view.root.removeFromParent();
    this.view = view;
    view.setPaint(this.paintOf(view.def));
    this.effects.attach(view);
    this.audio.setVoice(view.def.voice);
    this.drive.single = view.def.voice === 'electric';
    this.title.setCar(view.def);
  }

  /** From the title, the garage, the pause menu or the results: a fresh race, or free driving. */
  start(mode: 'race' | 'free' = 'free') {
    this.leaveRoom();
    this.mode = mode;
    this.audio.unlock();
    this.setUp(() => this.race.start(mode === 'race' ? { rivals: RIVALS.length, laps: RACE_LAPS, countdown: COUNTDOWN } : { rivals: 0, laps: Infinity, countdown: 0 }));
    this.resume();
  }

  private showRivals() { this.parts.rivals.show(this.race.racers.filter((r) => r !== this.race.player && !r.gone)); }

  private setUp(lineUp: () => void) {
    const { race } = this;
    this.parts.world.scene.add(this.view.root);
    this.effects.clear();
    lineUp();
    this.showRivals();
    this.hud.begin(race);
    this.rivalDrives.clear();
    this.camera.snap(this.car);
    this.accumulator = 0;
    this.newBest = false;
  }

  resume() {
    this.state = 'driving';
    this.audio.unlock();
    this.parts.platform.gameplayStart();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.refresh();
  }

  pause() {
    if (this.state !== 'driving') return;
    this.state = 'paused';
    this.input.release();
    this.parts.platform.gameplayStop();
    this.refresh();
    this.pauseMenu.root.querySelector<HTMLElement>('button')!.focus({ preventScroll: true });
  }

  /** The natural break between races, where portals may show an ad. The game is frozen and silent meanwhile. */
  private async leaveResults(next: () => void) {
    if (this.state !== 'finished') return;
    this.state = 'break';
    this.refresh();
    try {
      await this.parts.platform.adBreak(() => {});
    } catch (e) {
      console.warn('Ad break failed, continuing', e);
    }
    next();
  }

  private onRace(event: RaceEvent) {
    const { race, hud, audio } = this;
    if (event.type === 'count') { hud.countdown(String(event.n)); audio.cue('count'); }
    else if (event.type === 'go') { hud.countdown('Go'); audio.cue('go'); }
    else if (event.type === 'parked') this.showRivals();
    else if (event.racer !== race.player) return;
    else if (event.type === 'lap') {
      const { lap } = event;
      if (lap.best) { this.newBest = true; storage.set(`best.${this.parts.track.def.id}`, lap.time); }
      if (lap.lap === race.laps) return;
      if (lap.lap === race.laps - 1) { hud.notify('Final lap', formatTime(lap.time)); audio.setMood('final'); }
      else hud.notify(formatTime(lap.time), lap.best ? 'New best lap' : `Best ${formatTime(this.laps.best)}`);
    } else {
      const { position, finish } = race.player;
      if (this.online) this.room!.send({ type: 'finish', race: this.heat.number, time: finish! });
      this.endDriving(position === 1 ? 'Victory' : `Finished ${position}${ordinal(position)}`);
    }
  }

  private endDriving(title: string) {
    this.state = 'finished';
    this.sinceFinish = 0;
    this.input.release();
    this.parts.platform.gameplayStop();
    this.refresh();
    this.hud.notify(title);
    this.audio.cue('finish');
  }

  /** Draws every kind of object once behind the loading screen, so no shader compiles during a race. */
  warmUp() {
    this.showGarage();
    this.frame(1 / 60);
    this.setUp(() => this.race.start({ rivals: RIVALS.length, laps: RACE_LAPS, countdown: COUNTDOWN }));
    this.parts.renderer.shutter = 1;
    this.state = 'title';
    this.frame(1 / 60);
    this.frame(1 / 60);
    this.showTitle();
    this.frame(1 / 60);
  }

  run() {
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      const dt = Math.min((now - (this.last || now)) / 1000, 0.25);
      this.last = now;
      this.frame(dt);
      if (this.state === 'driving') this.parts.renderer.adapt(dt);
    };
    requestAnimationFrame(loop);
  }

  frame(dt: number) {
    const { rivals, world, renderer, showroom } = this.parts, { car, race, view } = this;
    this.audio.frame(dt, car.projection.s);
    if (this.state === 'garage') {
      this.parts.surroundings.hide();
      showroom.update(this.camera, this.aspect, dt);
      renderer.scene = showroom.scene;
      renderer.air = false;
      renderer.shutter = 0;
      renderer.render(dt);
      return;
    }
    renderer.scene = world.scene;
    renderer.air = true;
    const live = this.state === 'driving' || this.state === 'finished' || (this.state === 'paused' && this.online);
    let impact = 0;
    if (live || this.posing) {
      if (live && this.online) race.keepTime(this.sharedClock);
      const controls = this.state !== 'driving' ? IDLE : this.override?.(car) ?? this.input.read();
      if (controls === this.input.controls) this.help.apply(car, controls);
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT) {
        this.accumulator -= FIXED_DT;
        // After a long stall, slow time down instead of trying to catch up forever.
        if (++steps > (this.online ? MAX_STEPS_ONLINE : MAX_STEPS)) { this.accumulator = 0; break; }
        if (this.override && steps > 1) this.override(car);
        race.step(controls);
        impact = Math.max(impact, car.impact);
      }
      if (live && this.online) this.shareCar(dt);
      const alpha = this.accumulator / FIXED_DT;
      view.sync(car, alpha, dt);
      this.effects.update(car, view, race.racers.filter((r) => r.car !== car && !r.gone).map((r) => r.car), dt, impact);
      this.drive.update(car.speed, car.throttle, car.drifting, dt);
      world.update(dt, car.position);
      if (live) this.moveCamera(dt);
      else this.camera.showcase(view, this.aspect, dt);
      rivals.sync(alpha, dt, this.camera.camera, car.position, world.air.haze);
    }
    if (impact > 1) this.camera.shake(Math.min(0.75, impact / 16));
    if (live) {
      this.hud.update(race, this.drive, dt);
      this.audio.drive(car, this.drive, impact, dt);
      this.hearRivals(dt);
    }
    if (this.state === 'finished') {
      this.sinceFinish += dt;
      if (this.sinceFinish > RESULTS_DELAY) this.showResults();
    }
    const blur = this.state === 'driving' && this.settings.blur ? smoothstep(12, 70, car.speed) * 0.62 + (car.nitroActive ? 0.33 : 0) : 0;
    renderer.shutter = damp(renderer.shutter, blur, 5, dt);
    world.atmosphere.shadows.update(view.root.position, car.forward);
    renderer.render(live || this.posing ? dt : 0, [view.root, ...rivals.movers]);
    if (live || this.posing) this.parts.surroundings.update(world.scene, view.root);
  }

  private moveCamera(dt: number) {
    const { camera, race } = this;
    // Sweep in from the front of the car during the countdown; circle it after the flag.
    if (race.phase === 'countdown') camera.orbit = 2.5 * smoothstep(1.2, COUNTDOWN, -race.clock);
    else if (this.state === 'finished') camera.orbit = Math.min(camera.orbit + dt * 0.55, 2.5);
    else camera.orbit = 0;
    camera.update(this.car, this.view, this.aspect, dt);
  }

  private showResults() {
    const { hud, results, race } = this;
    results.update(race, this.view.paintColor, this.newBest);
    if (!results.root.hidden) return;
    hud.root.hidden = true;
    this.camera.aside = 0.17;
    results.root.hidden = false;
    results.root.querySelector<HTMLElement>('.go')!.focus({ preventScroll: true });
  }

  /** The nearest opponent of each engine type is heard, passing from side to side and bending in pitch. */
  private hearRivals(dt: number) {
    const { car, race } = this, nearest = new Map<EngineVoice, HeardRival>();
    for (const r of race.racers) {
      if (r.car === car || r.gone) continue;
      const voice = findCar(r.model).voice;
      let drive = this.rivalDrives.get(r.car);
      if (!drive) this.rivalDrives.set(r.car, (drive = Object.assign(new Drivetrain(), { single: voice === 'electric' })));
      drive.update(r.car.speed, r.car.throttle, false, dt);
      const x = r.car.position.x - car.position.x, z = r.car.position.z - car.position.z, distance = Math.hypot(x, z, r.car.position.y - car.position.y);
      if (distance >= (nearest.get(voice)?.distance ?? Infinity)) continue;
      const near = Math.max(distance, 1);
      nearest.set(voice, {
        voice, distance, revs: drive.revs, load: r.car.throttle, side: clamp((x * car.right.x + z * car.right.z) / near, -1, 1),
        closing: -((r.car.velocity.x - car.velocity.x) * x + (r.car.velocity.z - car.velocity.z) * z) / near,
      });
    }
    this.audio.hearRivals([...nearest.values()]);
  }

  private toggleMute() {
    this.muted = !this.muted;
    storage.set('muted', this.muted);
    this.audio.setMuted(this.muted);
    return this.muted;
  }
}
