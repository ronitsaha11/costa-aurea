/** The field. Names and looks only, plus how good each driver is; the cars perform identically. */
export interface RivalProfile { name: string; /** Car id in the catalogue. */ model: string; color: string; /** 0..1 driving ability. */ skill: number; /** Preferred offset from the racing line, metres. */ habit: number }

export const RIVALS: RivalProfile[] = [
  { name: 'Moreau', model: 'solenne', color: '#d9d2c2', skill: 0.52, habit: 0 },
  { name: 'Sato', model: 'astrel', color: '#0b2a63', skill: 0.47, habit: 0.5 },
  { name: 'Ferrante', model: 'tessaro', color: '#c24a08', skill: 0.41, habit: -0.6 },
  { name: 'Okafor', model: 'marenza', color: '#0d3b2a', skill: 0.35, habit: 0.9 },
  { name: 'Lindqvist', model: 'astrel', color: '#8a93a0', skill: 0.29, habit: -0.9 },
  { name: 'Reyes', model: 'tessaro', color: '#4a1240', skill: 0.23, habit: 1.2 },
  { name: 'Vale', model: 'marenza', color: '#b0701a', skill: 0.17, habit: -1.2 },
];
