const TARGET = 1 / 60;
const STEP = 0.15;

/**
 * Lowers render resolution when the GPU is too slow, and raises it again when there is headroom.
 *
 * A device capped below 60 fps (battery saver, 30 Hz video mode) looks slow but gains nothing from
 * fewer pixels. So every reduction is a trial: if frames do not get faster, it is undone.
 */
export class AdaptiveResolution {
  scale = 1;
  private readonly min = 0.55;
  private elapsed = 0;
  private frames = 0;
  private trial: { from: number; frame: number } | null = null;
  private patience = 0;
  private smoothFor = 0;

  /** Feed one frame time; returns true when `scale` changed. */
  update(dt: number): boolean {
    // Hitches (tab switch, garbage collection) say nothing about sustained speed.
    if (dt <= 0 || dt > 0.1) return false;
    this.elapsed += dt; this.frames++;
    if (this.elapsed < 1) return false;
    const frame = this.elapsed / this.frames;
    this.patience -= this.elapsed;
    this.smoothFor = frame < TARGET * 1.06 ? this.smoothFor + this.elapsed : 0;
    this.elapsed = this.frames = 0;

    const slow = frame > TARGET * 1.15;
    if (this.trial) {
      if (!slow || frame < this.trial.frame * 0.94) this.trial = null; // it helped: keep the new scale
      else if (this.scale > this.min) return this.set(this.scale - STEP);
      else {
        // Even the lowest resolution changed nothing, so pixels are not the problem.
        const { from } = this.trial;
        this.trial = null;
        this.patience = 60;
        return this.set(from);
      }
    }
    if (slow && this.patience <= 0 && this.scale > this.min) {
      // Vsync rounds frame times up to whole refreshes, so one step may not show; the trial
      // keeps stepping down until something improves or it runs out of room.
      this.trial = { from: this.scale, frame };
      return this.set(this.scale - STEP);
    }
    if (this.smoothFor > 14 && this.scale < 1) {
      this.smoothFor = 0;
      return this.set(Math.min(1, this.scale + 0.05));
    }
    return false;
  }

  private set(wanted: number) {
    const scale = Math.max(this.min, wanted);
    const changed = scale !== this.scale;
    this.scale = scale;
    return changed;
  }
}
