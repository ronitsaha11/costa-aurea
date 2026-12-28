/** The only place that knows which portal hosts the game. The rest of the code calls these hooks. */
export interface Platform {
  readonly name: string;
  init(): Promise<void>;
  loadingFinished(): void;
  /** Call on every transition into or out of active driving; duplicates are filtered. */
  gameplayStart(): void;
  gameplayStop(): void;
  /** Natural break between races. Resolves when play may continue. */
  adBreak(onPause: () => void): Promise<void>;
  /** Portal-level mute, which must override the in-game setting. */
  onMuteChange(listener: (muted: boolean) => void): void;
}

abstract class Base implements Platform {
  abstract readonly name: string;
  private playing = false;
  async init() {}
  loadingFinished() {}
  gameplayStart() { if (!this.playing) { this.playing = true; this.start(); } }
  gameplayStop() { if (this.playing) { this.playing = false; this.stop(); } }
  async adBreak(_onPause: () => void) {}
  onMuteChange(_listener: (muted: boolean) => void) {}
  protected start() {}
  protected stop() {}
}

class Standalone extends Base { readonly name = 'standalone'; }

const loadScript = (src: string) => new Promise<void>((resolve, reject) => {
  const s = document.createElement('script');
  s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error(`Failed to load ${src}`));
  document.head.append(s);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
class CrazyGames extends Base {
  readonly name = 'crazygames';
  private sdk: any = null;
  override async init() {
    await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js');
    const sdk = (window as any).CrazyGames.SDK;
    await sdk.init();
    // Calls throw outside CrazyGames domains and localhost, so stay inert there.
    if (sdk.environment === 'disabled') return;
    this.sdk = sdk;
    sdk.game.loadingStart();
  }
  override loadingFinished() { this.sdk?.game.loadingStop(); }
  protected override start() { this.sdk?.game.gameplayStart(); }
  protected override stop() { this.sdk?.game.gameplayStop(); }
  override adBreak(onPause: () => void) {
    if (!this.sdk) return Promise.resolve();
    return new Promise<void>((done) => this.sdk.ad.requestAd('midgame', { adStarted: onPause, adError: () => done(), adFinished: () => done() }));
  }
  override onMuteChange(listener: (muted: boolean) => void) {
    if (!this.sdk) return;
    listener(!!this.sdk.game.settings?.muteAudio);
    this.sdk.game.addSettingsChangeListener((s: any) => listener(!!s.muteAudio));
  }
}

class Poki extends Base {
  readonly name = 'poki';
  private sdk: any = null;
  override async init() {
    await loadScript('https://game-cdn.poki.com/scripts/v2/poki-sdk.js');
    const sdk = (window as any).PokiSDK;
    await sdk.init();
    this.sdk = sdk;
  }
  override loadingFinished() { this.sdk?.gameLoadingFinished(); }
  protected override start() { this.sdk?.gameplayStart(); }
  protected override stop() { this.sdk?.gameplayStop(); }
  override async adBreak(onPause: () => void) { await this.sdk?.commercialBreak(onPause); }
}

/** Chosen at build time (`npm run build:poki`), so no portal ever ships another portal's SDK. */
export async function createPlatform(): Promise<Platform> {
  const mode = import.meta.env.MODE;
  const platform = mode === 'crazygames' ? new CrazyGames() : mode === 'poki' ? new Poki() : new Standalone();
  try {
    await platform.init();
  } catch (e) {
    // Ad blockers often stop portal SDKs. The game must still be playable.
    console.warn(`${platform.name} SDK unavailable, continuing without it`, e);
  }
  return platform;
}
