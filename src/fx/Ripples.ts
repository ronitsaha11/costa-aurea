import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RepeatWrapping, RGBAFormat, ShaderMaterial, Vector2, Vector4, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SCREEN } from './shaders';

const DROPS = 8, STEP = 1 / 60;

/**
 * Water surface solved on the GPU with the wave equation: each cell is pulled towards its neighbours, so
 * anything that disturbs it sends out rings that spread, cross and reflect. `texture` holds the slope in
 * RG and the height in B, and repeats every `metres`.
 */
export class RippleField {
  readonly texture;
  private readonly states: WebGLRenderTarget[];
  private readonly slopes: WebGLRenderTarget;
  private readonly solve: ShaderMaterial;
  private readonly slope: ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly drops: Vector4[] = [];
  private debt = 0;
  private flip = 0;
  private energy = 0;

  /** `moving` fields follow a point through the world and forget what they leave behind. */
  constructor(private readonly gl: WebGLRenderer, size: number, readonly metres: number, private readonly moving: boolean, damping: number) {
    const common = { type: HalfFloatType, format: RGBAFormat, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false } as const;
    this.states = [0, 1].map(() => new WebGLRenderTarget(size, size, { ...common, minFilter: NearestFilter, magFilter: NearestFilter }));
    this.slopes = new WebGLRenderTarget(size, size, { ...common, minFilter: moving ? LinearFilter : LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: !moving });
    this.slopes.texture.anisotropy = moving ? 1 : 4;
    this.texture = this.slopes.texture;
    this.solve = new ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { uState: { value: null }, uTexel: { value: 1 / size }, uDrops: { value: Array.from({ length: DROPS }, () => new Vector4(0, 0, 1, 0)) }, uCentre: { value: new Vector2() }, uDamping: { value: damping } },
      vertexShader: SCREEN,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D uState; uniform float uTexel, uDamping; uniform vec4 uDrops[${DROPS}]; uniform vec2 uCentre;
        void main() {
          vec2 h = texture2D(uState, vUv).xy, e = vec2(uTexel, 0.0);
          float around = texture2D(uState, vUv + e.xy).x + texture2D(uState, vUv - e.xy).x + texture2D(uState, vUv + e.yx).x + texture2D(uState, vUv - e.yx).x;
          float next = (2.0 * h.x - h.y + 0.32 * (around - 4.0 * h.x));
          next = mix(next, around * 0.25, 0.015) * uDamping;
          for (int i = 0; i < ${DROPS}; i++) {
            vec2 d = abs(vUv - uDrops[i].xy); d = min(d, 1.0 - d);
            next += uDrops[i].w * exp(-dot(d, d) / (uDrops[i].z * uDrops[i].z));
          }
          float keep = 1.0;
          ${moving ? 'vec2 away = abs(vUv - uCentre); away = min(away, 1.0 - away); keep = 1.0 - smoothstep(0.38, 0.47, max(away.x, away.y));' : ''}
          gl_FragColor = vec4(clamp(vec2(next, h.x), -2.0, 2.0) * keep, 0.0, 1.0);
        }`,
    });
    this.slope = new ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { uState: { value: null }, uTexel: { value: 1 / size }, uScale: { value: size / metres / 2 } },
      vertexShader: SCREEN,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D uState; uniform float uTexel, uScale;
        void main() {
          vec2 e = vec2(uTexel, 0.0);
          vec2 s = vec2(texture2D(uState, vUv + e.xy).x - texture2D(uState, vUv - e.xy).x, texture2D(uState, vUv + e.yx).x - texture2D(uState, vUv - e.yx).x) * uScale;
          gl_FragColor = vec4(s, texture2D(uState, vUv).x, 1.0);
        }`,
    });
    for (const t of this.states) { gl.setRenderTarget(t); gl.setClearColor(0, 0); gl.clear(); }
    gl.setRenderTarget(null);
  }

  /** Something touches the water at world x, z. `strength` is metres. */
  drop(x: number, z: number, radius: number, strength: number) {
    if (this.drops.length < DROPS * 3) this.drops.push(new Vector4(fract(x / this.metres), fract(z / this.metres), radius / this.metres, strength));
    this.energy = 1;
  }

  update(dt: number, x = 0, z = 0) {
    // Calm water needs no solving.
    this.energy *= Math.exp(-dt * 0.35);
    if (this.moving && this.energy < 0.02) return;
    const { gl, quad, solve, slope, states } = this, auto = gl.autoClear;
    this.debt = Math.min(this.debt + dt, STEP * 3);
    if (this.debt < STEP) return;
    gl.autoClear = false;
    solve.uniforms.uCentre.value.set(fract(x / this.metres), fract(z / this.metres));
    while (this.debt >= STEP) {
      this.debt -= STEP;
      const list = solve.uniforms.uDrops.value as Vector4[];
      for (const d of list) { const from = this.drops.shift(); if (from) d.copy(from); else d.set(0, 0, 1, 0); }
      solve.uniforms.uState.value = states[this.flip].texture;
      this.flip ^= 1;
      quad.material = solve;
      gl.setRenderTarget(states[this.flip]); quad.render(gl);
    }
    slope.uniforms.uState.value = states[this.flip].texture;
    quad.material = slope;
    gl.setRenderTarget(this.slopes); quad.render(gl);
    gl.setRenderTarget(null);
    gl.autoClear = auto;
  }
}
const fract = (v: number) => v - Math.floor(v);

/** The two fields the game uses: open water everywhere, and the puddles around the car. */
export class Ripples {
  /** Never still: breeze and falling drops. Repeats, so sea, pools and puddles can all read it. */
  readonly open: RippleField;
  /** Reacts to wheels. */
  readonly near: RippleField;
  private drip = 0;

  constructor(gl: WebGLRenderer, size: number) {
    this.open = new RippleField(gl, size, 16, false, 0.996);
    this.near = new RippleField(gl, size, 24, true, 0.986);
    // Start with moving water rather than a flat sheet.
    for (let i = 0; i < 24; i++) { this.breeze(); this.open.update(STEP * 3); }
  }

  private breeze() {
    const m = this.open.metres;
    for (let i = 0; i < 2; i++) this.open.drop(Math.random() * m, Math.random() * m, 0.25 + Math.random() * 0.75, (Math.random() - 0.5) * 0.035);
  }

  update(dt: number, x: number, z: number) {
    this.drip += dt;
    if (this.drip > 0.03) { this.drip = 0; this.breeze(); }
    this.open.update(dt);
    this.near.update(dt, x, z);
  }
}
