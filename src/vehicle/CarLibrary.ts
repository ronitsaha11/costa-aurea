import type { Surroundings } from '../fx/Surroundings';
import { type CarDefinition, CARS } from './carCatalog';
import { CarView } from './CarView';

/** Full-detail cars, each downloaded once: the chosen one before the game starts, the others when there is time. */
export class CarLibrary {
  private readonly views = new Map<string, Promise<CarView>>();

  constructor(private readonly surroundings: Surroundings) {}

  get(def: CarDefinition): Promise<CarView> {
    let view = this.views.get(def.id);
    if (!view) {
      view = CarView.load(def, this.surroundings);
      this.views.set(def.id, view);
      // A dropped connection must not lock the car out until the page is reloaded.
      view.catch(() => this.views.delete(def.id));
    }
    return view;
  }

  /** One at a time, so a slow connection is never saturated. */
  async preload() {
    for (const def of CARS) await this.get(def).catch(() => {});
  }
}
