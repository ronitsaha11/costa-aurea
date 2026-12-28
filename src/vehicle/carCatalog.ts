/**
 * Appearance only. There is deliberately nowhere to put performance data: every car is driven by
 * VEHICLE_SPEC. To add a car, export a GLB that follows docs/CAR_ASSETS.md and list it here.
 */
export type EngineVoice = 'v12' | 'v8' | 'race' | 'electric';

export interface CarDefinition {
  id: string;
  name: string;
  tagline: string;
  /** Relative to the site root; must stay relative for portal hosting. */
  model: string;
  /** The same car with about a fifth of the triangles, for opponents. */
  lightModel: string;
  paints: { id: string; name: string; color: string; flake: number }[];
  /** Where nitro flames appear, in model space (+Z forward). At most four. */
  exhausts: [number, number, number][];
  /** Engine note. Sound only. */
  voice: EngineVoice;
}

export const CARS: CarDefinition[] = [
  {
    id: 'solenne',
    name: 'Solenne V12',
    tagline: 'Mid-engined grand hypercar',
    model: 'models/cars/solenne.glb',
    lightModel: 'models/cars/solenne.light.glb',
    paints: [
      { id: 'rosso', name: 'Rosso Corallo', color: '#b00a10', flake: 0.8 },
      { id: 'notte', name: 'Blu Notte', color: '#0b2a63', flake: 0.65 },
      { id: 'oro', name: 'Oro Antico', color: '#b0701a', flake: 0.75 },
      { id: 'avorio', name: 'Avorio', color: '#d9d2c2', flake: 0.15 },
      { id: 'grafite', name: 'Grafite', color: '#23262b', flake: 0.7 },
      { id: 'verde', name: 'Verde Pineta', color: '#0d3b2a', flake: 0.6 },
    ],
    exhausts: [[-0.2, 0.52, -2.22], [-0.08, 0.52, -2.22], [0.08, 0.52, -2.22], [0.2, 0.52, -2.22]],
    voice: 'v12',
  },
  {
    id: 'marenza',
    name: 'Marenza GT',
    tagline: 'Front-engined grand tourer',
    model: 'models/cars/marenza.glb',
    lightModel: 'models/cars/marenza.light.glb',
    paints: [
      { id: 'brughiera', name: 'Verde Brughiera', color: '#0c3a28', flake: 0.6 },
      { id: 'argento', name: 'Argento', color: '#8f969c', flake: 0.85 },
      { id: 'bordeaux', name: 'Bordeaux', color: '#4a0712', flake: 0.7 },
      { id: 'tempesta', name: 'Blu Tempesta', color: '#1c3f5c', flake: 0.75 },
      { id: 'champagne', name: 'Champagne', color: '#a88f68', flake: 0.8 },
      { id: 'nero', name: 'Nero', color: '#0c0d10', flake: 0.5 },
    ],
    exhausts: [[-0.62, 0.375, -2.22], [-0.5, 0.375, -2.22], [0.5, 0.375, -2.22], [0.62, 0.375, -2.22]],
    voice: 'v8',
  },
  {
    id: 'tessaro',
    name: 'Tessaro RS',
    tagline: 'Track-bred hypercar',
    model: 'models/cars/tessaro.glb',
    lightModel: 'models/cars/tessaro.light.glb',
    paints: [
      { id: 'arancio', name: 'Arancio Lava', color: '#d2480a', flake: 0.55 },
      { id: 'bianco', name: 'Bianco Gara', color: '#dcdcd8', flake: 0.1 },
      { id: 'giallo', name: 'Giallo Sole', color: '#d99a06', flake: 0.3 },
      { id: 'azzurro', name: 'Azzurro', color: '#1267a8', flake: 0.6 },
      { id: 'viola', name: 'Viola Notte', color: '#3c1450', flake: 0.75 },
      { id: 'canna', name: 'Canna di Fucile', color: '#33373c', flake: 0.8 },
    ],
    exhausts: [[-0.075, 0.55, -2.22], [0.075, 0.55, -2.22]],
    voice: 'race',
  },
  {
    id: 'astrel',
    name: 'Astrel E',
    tagline: 'Electric hypercar',
    model: 'models/cars/astrel.glb',
    lightModel: 'models/cars/astrel.light.glb',
    paints: [
      { id: 'ghiaccio', name: 'Ghiaccio', color: '#a9bcc6', flake: 0.7 },
      { id: 'perla', name: 'Perla', color: '#ddd8d2', flake: 0.2 },
      { id: 'abisso', name: 'Abisso', color: '#083442', flake: 0.75 },
      { id: 'rame', name: 'Rame', color: '#96441f', flake: 0.85 },
      { id: 'ametista', name: 'Ametista', color: '#4d3a78', flake: 0.8 },
      { id: 'onice', name: 'Onice', color: '#111317', flake: 0.6 },
    ],
    exhausts: [[-0.3, 0.43, -2.2], [0.3, 0.43, -2.2]],
    voice: 'electric',
  },
];

export const findCar = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];
