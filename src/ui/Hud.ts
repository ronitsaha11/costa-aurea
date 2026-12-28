import { clamp01 } from '../core/math';
import { formatTime } from '../game/LapTracker';
import type { Race, Racer } from '../game/Race';
import type { Track } from '../track/Track';
import type { Drivetrain } from '../vehicle/Drivetrain';
import { ordinal } from './Menus';

export class Hud {
  readonly root = document.createElement('div');
  onPause: () => void = () => {};
  units: 'kmh' | 'mph' = 'kmh';
  private readonly el: Record<string, HTMLElement> = {};
  private readonly cache = new Map<string, string>();
  private readonly me: SVGCircleElement;
  private readonly dots: SVGGElement;
  private readonly count: HTMLElement;
  private listIn = 0;
  private noteTimer = 0;
  private warning = false;

  constructor(track: Track) {
    this.root.className = 'hud';
    const pts: string[] = [];
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < track.count; i += 8) {
      const x = track.x[i], z = track.z[i];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      pts.push(`${x.toFixed(0)} ${z.toFixed(0)}`);
    }
    const k = Math.floor(track.startS / track.spacing), sx = track.x[k], sz = track.z[k], nx = -track.tz[k] * 48, nz = track.tx[k] * 48;
    this.root.innerHTML = `
      <div class="laps"><div class="pos" data-k="posBox"><strong data-k="pos">1</strong><sup data-k="nth">st</sup><small data-k="field"></small></div><b data-k="time">0:00.000</b><span><em>Lap</em><i data-k="lap">1</i></span><span><em>Best</em><i data-k="best">--:--.---</i></span><ol class="order" data-k="order"></ol></div>
      <svg class="map" viewBox="${minX - 60} ${minZ - 60} ${maxX - minX + 120} ${maxZ - minZ + 120}" aria-hidden="true">
        <path class="bed" d="M${pts.join('L')}Z"/><path class="way" d="M${pts.join('L')}Z"/><path class="line" d="M${sx - nx} ${sz - nz}L${sx + nx} ${sz + nz}"/><g class="rivals"></g><circle class="me" r="34"/></svg>
      <div class="count" aria-live="assertive"></div>
      <div class="note" data-k="note"></div>
      <div class="dash"><div class="speed" data-k="speed">0</div><div class="unit"><span data-k="unit">km/h</span><span class="gear" data-k="gear">1</span></div>
        <div class="bar revs" data-k="revsBox"><i data-k="revs"></i></div><div class="bar nos" data-k="nosBox"><i data-k="nos"></i></div></div>
      <button class="pausebtn" aria-label="Pause" style="pointer-events:auto"></button>`;
    this.root.querySelectorAll<HTMLElement>('[data-k]').forEach((e) => (this.el[e.dataset.k!] = e));
    this.me = this.root.querySelector('.me')!;
    this.dots = this.root.querySelector('.rivals')!;
    this.count = this.root.querySelector('.count')!;
    this.root.querySelector('.pausebtn')!.addEventListener('click', () => this.onPause());
  }

  /** Touch the DOM only when a value actually changed. */
  private set(key: string, value: string, apply: (e: HTMLElement) => void) {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    apply(this.el[key]);
  }
  private text(key: string, v: string) { this.set(key, v, (e) => (e.textContent = v)); }

  /** Prepares the HUD for a new race or free drive. */
  begin(race: Race) {
    const { player, racers } = race;
    this.root.classList.toggle('solo', racers.length === 1);
    this.dots.innerHTML = racers.filter((r) => r !== player).map((r) => `<circle r="32" style="fill:${r.color}"/>`).join('');
    this.listIn = 0;
    this.noteTimer = 0;
    this.warning = false;
    this.el.note.classList.remove('show');
    this.count.textContent = '';
  }

  /** Big countdown digits that punch in and fade. */
  countdown(text: string) {
    this.count.textContent = text;
    this.count.animate([{ opacity: 0, transform: 'scale(1.7)' }, { opacity: 1, transform: 'scale(1)', offset: 0.18 }, { opacity: 1, transform: 'scale(.97)', offset: 0.7 }, { opacity: 0, transform: 'scale(.8)' }], { duration: 950, easing: 'ease-out', fill: 'forwards' });
  }

  /** Everybody's place, with the time gap to the player. */
  private listOrder({ order, player }: Race) {
    const gap = (r: Racer) => {
      if (r === player) return '';
      if (r.finish !== null) return 'Finished';
      if (r.gone) return 'Left';
      const metres = r.progress - player.progress, seconds = metres / Math.max(r.car.speed, player.car.speed, 20);
      return `${seconds > 0 ? '-' : '+'}${Math.abs(seconds).toFixed(1)}`;
    };
    const html = order.map((r) => `<li${r === player ? ' class="me"' : ''}><b>${r.position}</b>${r.name}<i>${gap(r)}</i></li>`).join('');
    this.set('order', html, (e) => (e.innerHTML = html));
  }

  update(race: Race, drive: Drivetrain, dt: number) {
    const { car, laps, position } = race.player;
    this.text('speed', String(Math.round(Math.abs(car.speed) * (this.units === 'mph' ? 2.23694 : 3.6))));
    this.text('unit', this.units === 'mph' ? 'mph' : 'km/h');
    this.text('gear', drive.gear < 0 ? 'R' : drive.single ? 'D' : String(drive.gear));
    const racing = race.racers.length > 1;
    this.text('time', formatTime(racing ? Math.max(race.clock, 0) : laps.time));
    this.text('lap', racing ? `${Math.min(laps.lap, race.laps)}/${race.laps}` : String(laps.lap));
    if (racing) {
      this.text('pos', String(position));
      this.text('nth', ordinal(position));
      this.text('field', `/${race.racers.length}`);
      this.listIn -= dt;
      if (this.listIn <= 0) { this.listIn = 0.25; this.listOrder(race); }
      let i = 0;
      for (const r of race.racers) {
        if (r === race.player) continue;
        const dot = this.dots.children[i++];
        if (r.gone) { dot.setAttribute('r', '0'); continue; }
        dot.setAttribute('cx', r.car.position.x.toFixed(0));
        dot.setAttribute('cy', r.car.position.z.toFixed(0));
      }
    }
    this.text('best', formatTime(laps.best));
    const scale = (v: number) => `scaleX(${clamp01(v).toFixed(3)})`;
    this.set('revs', scale(drive.revs), (e) => (e.style.transform = scale(drive.revs)));
    this.set('nos', scale(car.nitro), (e) => (e.style.transform = scale(car.nitro)));
    this.set('revsBox', String(drive.revs > 0.9), (e) => e.classList.toggle('hot', drive.revs > 0.9));
    this.set('nosBox', String(car.nitroActive), (e) => e.classList.toggle('on', car.nitroActive));
    this.me.setAttribute('cx', car.position.x.toFixed(0));
    this.me.setAttribute('cy', car.position.z.toFixed(0));

    this.noteTimer -= dt;
    if (laps.wrongWay) { this.warning = true; this.show('Wrong way', '', true); }
    else if (this.warning || (this.noteTimer <= 0 && this.noteTimer + dt > 0)) { this.warning = false; this.el.note.classList.remove('show'); }
  }

  notify(title: string, detail = '') {
    this.show(title, detail, false);
    this.noteTimer = 3;
  }

  private show(title: string, detail: string, bad: boolean) {
    const { note } = this.el;
    if (note.dataset.v !== title + detail) {
      note.dataset.v = title + detail;
      note.textContent = title;
      if (detail) note.append(Object.assign(document.createElement('small'), { textContent: detail }));
    }
    note.classList.toggle('bad', bad);
    note.classList.add('show');
  }
}
