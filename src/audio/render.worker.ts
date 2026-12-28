import { render, type SoundName } from './render';

/** Computes sounds away from the main thread, so loading and driving are never held up. */
self.onmessage = (e: MessageEvent<SoundName[]>) => {
  for (const name of e.data) {
    const sound = render(name);
    (self as unknown as Worker).postMessage({ name, ...sound }, [sound.samples.buffer]);
  }
};
