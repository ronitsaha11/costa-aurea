import { cleanCode, CODE_LENGTH, MAX_PLAYERS, NAME_LENGTH, type RoomInfo } from '../net/protocol';
import { findCar } from '../vehicle/carCatalog';

/** Rooms: first create or join one, then wait there together between races. */
export function createFriends(on: { create(name: string): void; join(name: string, code: string): void; start(): void; garage(): void; leave(): void }) {
  const root = document.createElement('section');
  root.className = 'friends';
  root.hidden = true;
  root.innerHTML = `
    <h2>Race with friends</h2>
    <form class="enter" autocomplete="off">
      <label><span>Your name</span><input type="text" name="name" maxlength="${NAME_LENGTH}" spellcheck="false"></label>
      <button type="button" class="go" data-a="create">Create a room</button>
      <label><span>Or join with a friend's code</span><span class="join"><input type="text" name="code" class="code" maxlength="${CODE_LENGTH + 3}" spellcheck="false" autocapitalize="characters" enterkeyhint="go"><button class="plain" data-join>Join</button></span></label>
      <p class="status" role="status"></p>
      <button type="button" class="plain" data-a="leave">Main menu</button>
    </form>
    <div class="room" hidden>
      <p class="label">Room code</p><p class="big"></p>
      <button class="plain" data-a="copy">Copy invite link</button>
      <ul></ul>
      <p class="status" role="status"></p>
      <div class="start"><button class="go" data-a="start">Start race</button><button class="plain" data-a="garage">Change car</button><button class="plain" data-a="leave">Leave the room</button></div>
    </div>`;
  const get = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const form = get<HTMLFormElement>('form'), room = get('.room'), name = get<HTMLInputElement>('[name="name"]'), code = get<HTMLInputElement>('[name="code"]');
  const [entry, waiting] = root.querySelectorAll<HTMLElement>('.status'), list = get('ul'), go = get<HTMLButtonElement>('[data-a="start"]'), copy = get('[data-a="copy"]');
  let link: string | null = null, shared = '', copied = 0;

  const say = (text: string, bad = false) => { entry.textContent = text; entry.classList.toggle('bad', bad); };
  const busy = (yes: boolean) => form.querySelectorAll<HTMLInputElement>('input, [data-a="create"], [data-join]').forEach((e) => (e.disabled = yes));
  const enter = (join: boolean) => {
    const typed = cleanCode(code.value);
    if (join && typed.length < CODE_LENGTH) { say(`A room code has ${CODE_LENGTH} letters.`, true); code.focus(); return; }
    say('Connecting');
    busy(true);
    if (join) on.join(name.value, typed); else on.create(name.value);
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); enter(true); });
  // Enter in the name box creates a room only if no code was typed.
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !code.value) { e.preventDefault(); enter(false); } });
  code.addEventListener('input', () => { const at = code.selectionStart; code.value = code.value.toUpperCase(); code.setSelectionRange(at, at); lead(); });
  root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'create') enter(false);
    else if (a === 'start') on.start();
    else if (a === 'garage') on.garage();
    else if (a === 'leave') on.leave();
    else if (a === 'copy') void copyText(shared).then((ok) => {
      copy.textContent = ok ? 'Copied' : 'Could not copy. Share the code instead.';
      clearTimeout(copied);
      copied = window.setTimeout(label, 2200);
    });
  });
  /** The orange button is the likely one: Join as soon as there is a code. */
  const lead = () => {
    const joining = code.value !== '';
    for (const [button, first] of [[get('[data-join]'), joining], [get('[data-a="create"]'), !joining]] as const) { button.classList.toggle('go', first); button.classList.toggle('plain', !first); }
  };
  const label = () => (copy.textContent = link ? 'Copy invite link' : 'Copy code');

  return {
    root,
    /** Before a room: `problem` says why the last attempt failed. */
    showEntry(was: { name: string; code?: string }, problem = '') {
      form.hidden = false; room.hidden = true;
      busy(false);
      name.value = was.name;
      if (was.code !== undefined) code.value = was.code;
      lead();
      say(problem, true);
      if (!root.hidden) (code.value ? get('[data-join]') : name).focus({ preventScroll: true });
    },
    /** `invite` is the address that opens this room, or null where the game has no address of its own. */
    showRoom(info: RoomInfo, invite: string | null) {
      const arriving = room.hidden;
      form.hidden = true; room.hidden = false;
      link = invite; shared = invite ?? info.code;
      get('.big').textContent = info.code;
      if (arriving) label();
      list.replaceChildren(...info.players.map((p) => {
        const li = document.createElement('li'), dot = document.createElement('i'), who = document.createElement('b'), note = document.createElement('span');
        dot.style.background = p.color;
        who.textContent = p.name;
        note.textContent = [findCar(p.car).name, p.id === info.host && 'host', p.id === info.you && 'you'].filter(Boolean).join(', ');
        li.append(dot, who, note);
        return li;
      }));
      const host = info.you === info.host, alone = info.players.length < 2, leader = info.players.find((p) => p.id === info.host)!.name;
      go.hidden = !host;
      go.disabled = alone || info.racing;
      waiting.textContent = info.racing ? 'A race is still on. You are in the next one.' : alone ? 'Waiting for friends to join.'
        : host ? `${info.players.length} of ${MAX_PLAYERS} places taken. Start when everybody is here.` : `Waiting for ${leader} to start the race.`;
      if (arriving && !root.hidden) (host && !go.disabled ? go : copy).focus({ preventScroll: true });
    },
  };
}

/** The clipboard needs a secure page; a friend's computer on the same network is not one, so there is an older way too. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = Object.assign(document.createElement('textarea'), { value: text });
    box.style.cssText = 'position:fixed;opacity:0;user-select:text;-webkit-user-select:text';
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }
}
