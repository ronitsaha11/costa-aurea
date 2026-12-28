import type { Settings } from '../core/settings';
import { formatTime } from '../game/LapTracker';
import type { Race } from '../game/Race';
import type { CarDefinition } from '../vehicle/carCatalog';

/** 1st, 2nd, 3rd, 4th. */
export const ordinal = (n: number) => ['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th';

const element = (html: string) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
};

export function createTitle(on: { race(): void; friends: (() => void) | null; free(): void; garage(): void; settings(): void }) {
  const root = element(`
    <section class="menu"><h1>Costa<br>Aurea</h1>
      <div class="car"><strong></strong><span></span>
        <div class="start"><button class="go">Race</button>${on.friends ? '<button class="plain" data-a="friends">With friends</button>' : ''}<button class="plain" data-a="free">Free drive</button><button class="plain" data-a="garage">Garage</button><button class="plain" data-a="settings">Settings</button></div></div>
      <dl class="keys"><dt>WASD / Arrows</dt><dd>Drive and steer</dd><dt>Space</dt><dd>Drift</dd><dt>Shift</dt><dd>Nitro</dd><dt>R</dt><dd>Reset car</dd><dt>Esc</dt><dd>Pause</dd></dl>
    </section>`);
  root.querySelector('.go')!.addEventListener('click', on.race);
  if (on.friends) root.querySelector('[data-a="friends"]')!.addEventListener('click', on.friends);
  root.querySelector('[data-a="free"]')!.addEventListener('click', on.free);
  root.querySelector('[data-a="garage"]')!.addEventListener('click', on.garage);
  root.querySelector('[data-a="settings"]')!.addEventListener('click', on.settings);
  return {
    root,
    setCar(car: CarDefinition) {
      root.querySelector('strong')!.textContent = car.name;
      root.querySelector('.car span')!.textContent = car.tagline;
    },
  };
}

/** Car and paint selection. The car itself is drawn behind it by the showroom. */
export function createGarage(cars: CarDefinition[], on: { car(def: CarDefinition): void; paint(id: string): void; turn(dx: number, dy: number): void; race(): void; back(): void }) {
  const root = element(`
    <section class="garage" hidden><h2>Garage</h2>
      <div class="pick"><div class="cars" role="group" aria-label="Car">${cars.map((c) => `<button data-c="${c.id}">${c.name}</button>`).join('')}</div>
        <p class="detail" role="status"></p>
        <div class="paints" role="group" aria-label="Paint"></div>
        <div class="start"><button class="go">Race</button><button class="plain">Main menu</button></div></div>
      <p class="hint">Drag to turn the car<br>Every car performs exactly the same</p>
    </section>`);
  const detail = root.querySelector('.detail')!, paints = root.querySelector<HTMLElement>('.paints')!;
  const buttons = [...root.querySelectorAll<HTMLElement>('[data-c]')];
  const pick = (id: string) => on.car(cars.find((c) => c.id === id)!);
  buttons.forEach((b) => b.addEventListener('click', () => pick(b.dataset.c!)));
  paints.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-p]')?.dataset.p;
    if (id) on.paint(id);
  });
  root.querySelector('.go')!.addEventListener('click', on.race);
  root.querySelector('.plain')!.addEventListener('click', on.back);

  let marked = cars[0].id;
  const mark = (id: string) => {
    marked = id;
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === id)));
  };
  addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.code];
    if (root.hidden || !step) return;
    const next = cars[(cars.findIndex((c) => c.id === marked) + step + cars.length) % cars.length];
    pick(next.id);
    root.querySelector<HTMLElement>(`[data-c="${next.id}"]`)!.focus({ preventScroll: true });
  });
  let x = 0, y = 0;
  root.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    root.setPointerCapture(e.pointerId);
    x = e.clientX; y = e.clientY;
  });
  root.addEventListener('pointermove', (e) => {
    if (!root.hasPointerCapture(e.pointerId)) return;
    on.turn((e.clientX - x) / innerWidth, (e.clientY - y) / innerHeight);
    x = e.clientX; y = e.clientY;
  });

  return {
    root,
    /** While in a room with friends, the garage only leads back there. */
    setOnline(on: boolean) {
      root.querySelector<HTMLElement>('.go')!.hidden = on;
      root.querySelector('.plain')!.textContent = on ? 'Back to the room' : 'Main menu';
    },
    /** Shows a car that is ready. */
    setCar(car: CarDefinition, paint: string) {
      mark(car.id);
      const current = car.paints.find((p) => p.id === paint) ?? car.paints[0];
      detail.textContent = `${car.tagline}, ${current.name}`;
      if (paints.dataset.car !== car.id) {
        paints.dataset.car = car.id;
        paints.innerHTML = car.paints.map((p) => `<button data-p="${p.id}" style="--c:${p.color}" title="${p.name}" aria-label="${p.name}"></button>`).join('');
      }
      paints.querySelectorAll<HTMLElement>('[data-p]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === current.id)));
    },
    setLoading(car: CarDefinition) { mark(car.id); detail.textContent = `Loading ${car.name}`; },
    setFailed(car: CarDefinition, kept: CarDefinition) { mark(kept.id); detail.textContent = `${car.name} could not be loaded. Check your connection and try again.`; },
  };
}

export function createPause(on: { resume(): void; restart(): void; mute(): boolean; settings(): void; quit(): void }, muted: boolean) {
  const label = (m: boolean) => (m ? 'Sound off' : 'Sound on');
  const root = element(`<section class="pause" hidden><h2>Paused</h2><button data-a="resume">Resume</button><button data-a="restart">Restart</button><button data-a="mute">${label(muted)}</button><button data-a="settings">Settings</button><button data-a="quit">Main menu</button></section>`);
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (b?.dataset.a === 'mute') b.textContent = label(on.mute());
    else if (b) on[b.dataset.a as 'resume' | 'restart' | 'settings' | 'quit']();
  });
  const [heading, restart, quit] = ['h2', '[data-a="restart"]', '[data-a="quit"]'].map((s) => root.querySelector<HTMLElement>(s)!);
  return { root, setOnline(on: boolean) { heading.textContent = on ? 'Race menu' : 'Paused'; restart.hidden = on; quit.textContent = on ? 'Leave the room' : 'Main menu'; }, setMuted: (m: boolean) => (root.querySelector('[data-a="mute"]')!.textContent = label(m)) };
}

/** The result table stays live: opponents still on track are filled in as they cross the line. */
export function createResults(on: { again(): void; quit(): void }) {
  const root = element(`<section class="results" hidden><h2></h2><p></p><table><tbody></tbody></table><div class="start"><button class="go">Race again</button><button class="plain">Main menu</button></div></section>`);
  const title = root.querySelector('h2')!, detail = root.querySelector('p')!, body = root.querySelector('tbody')!;
  root.querySelector('.go')!.addEventListener('click', on.again);
  root.querySelector('.plain')!.addEventListener('click', on.quit);
  let shown = '';
  return {
    root,
    setOnline(on: boolean) {
      root.querySelector('.go')!.textContent = on ? 'Back to the room' : 'Race again';
      root.querySelector('.plain')!.textContent = on ? 'Leave the room' : 'Main menu';
    },
    update(race: Race, paint: string, newBest: boolean) {
      const { player, order } = race, first = order[0].finish ?? 0;
      const rows = order.map((r) => {
        const time = r.finish === null ? (r.gone ? 'Left' : race.closed ? 'Not finished' : 'On track') : r === order[0] ? formatTime(r.finish) : `+${(r.finish - first).toFixed(3)}`;
        return `<tr${r === player ? ' class="me"' : ''}><td>${r.position}</td><td><i style="background:${r === player ? paint : r.color}"></i>${r.name}</td><td>${time}</td></tr>`;
      }).join('');
      if (rows === shown) return;
      shown = rows;
      title.innerHTML = player.finish === null ? 'Out of time' : player.position === 1 ? 'Victory' : `${player.position}<sup>${ordinal(player.position)}</sup> place`;
      detail.textContent = `Best lap ${formatTime(player.laps.fastest)}${newBest ? ', a new record' : ''}`;
      body.innerHTML = rows;
    },
  };
}

/** Every change applies and is saved at once, except graphics, which needs the game to load again. */
export function createSettings(on: { change(s: Settings): void; reload(): void; close(): void }) {
  const slider = (key: string, name: string) => `<label class="row"><span>${name}</span><input type="range" min="0" max="10" step="1" data-k="${key}"></label>`;
  const choice = (key: string, name: string, options: [string, string][], note = '') =>
    `<div class="row"><span>${name}${note && `<small>${note}</small>`}</span><div class="choice" role="group" aria-label="${name}">${options.map(([v, text]) => `<button data-k="${key}" data-v="${v}">${text}</button>`).join('')}</div></div>`;
  const onOff: [string, string][] = [['false', 'Off'], ['true', 'On']];
  const root = element(`
    <section class="settings" hidden role="dialog" aria-label="Settings"><h2>Settings</h2><div class="rows">
      ${slider('music', 'Music')}${slider('effects', 'Effects')}
      ${choice('autoThrottle', 'Automatic throttle', onOff, 'Accelerates for you')}
      ${choice('brakeHelp', 'Braking help', onOff, 'Slows down for corners')}
      ${choice('units', 'Speed', [['kmh', 'km/h'], ['mph', 'mph']])}
      ${choice('shake', 'Camera shake', onOff)}${choice('blur', 'Speed blur', onOff)}
      ${choice('graphics', 'Graphics', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}
      <div class="row reload" hidden><span>Graphics change when the game reloads. A race in progress is lost.</span><button class="plain" data-a="reload">Reload now</button></div>
      </div><button class="go">Done</button>
    </section>`);
  let now: Settings, loaded: Settings['graphics'] | null = null;
  const show = () => {
    root.querySelectorAll<HTMLInputElement>('input').forEach((i) => {
      const v = Math.round((now[i.dataset.k as 'music' | 'effects']) * 10);
      i.value = String(v);
      i.style.setProperty('--v', `${v * 10}%`);
    });
    root.querySelectorAll<HTMLElement>('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(String(now[b.dataset.k as keyof Settings]) === b.dataset.v)));
    root.querySelector<HTMLElement>('.reload')!.hidden = now.graphics === loaded;
  };
  const change = (key: string, value: unknown) => { now = { ...now, [key]: value }; show(); on.change(now); };
  root.addEventListener('input', (e) => { const i = e.target as HTMLInputElement; change(i.dataset.k!, Number(i.value) / 10); });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.v) change(b.dataset.k!, b.dataset.v === 'true' ? true : b.dataset.v === 'false' ? false : b.dataset.v);
    else if (b.dataset.a) on.reload();
    else on.close();
  });
  return {
    root,
    open(s: Settings) {
      now = s;
      loaded ??= s.graphics;
      show();
      root.hidden = false;
      root.querySelector<HTMLElement>('input')!.focus({ preventScroll: true });
    },
  };
}
