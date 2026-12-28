import { AdditiveBlending, HalfFloatType, NoBlending, RGBAFormat, ShaderMaterial, type Texture, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SCREEN } from './shaders';

/** Glow around bright light: a chain of ever smaller copies, added back up. A few cheap samples per step give a very wide blur. */
export class Bloom {
  private readonly chain: WebGLRenderTarget[];
  private readonly down: ShaderMaterial;
  private readonly up: ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(levels: number) {
    this.chain = Array.from({ length: levels }, () => new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false }));
    const make = (blending: typeof AdditiveBlending | typeof NoBlending, main: string) => new ShaderMaterial({
      depthTest: false, depthWrite: false, blending, uniforms: { uFrom: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 } },
      vertexShader: SCREEN, fragmentShader: `varying vec2 vUv; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uFirst; ${main}`,
    });
    this.down = make(NoBlending, /* glsl */ `
      vec3 take(vec2 o) {
        vec3 c = min(texture2D(uFrom, vUv + o * uTexel).rgb, vec3(24.0));
        if (uFirst < 0.5) return c;
        float l = max(c.r, max(c.g, c.b));
        c *= smoothstep(1.0, 1.7, l);
        return c / (1.0 + l * 0.12); // one hot pixel must not flicker
      }
      void main() { gl_FragColor = vec4((take(vec2(-1, -1)) + take(vec2(1, -1)) + take(vec2(-1, 1)) + take(vec2(1, 1)) + take(vec2(0)) * 2.0) / 6.0, 1.0); }`);
    this.up = make(AdditiveBlending, /* glsl */ `
      void main() {
        vec3 c = texture2D(uFrom, vUv).rgb * 4.0;
        c += (texture2D(uFrom, vUv + vec2(uTexel.x, 0)).rgb + texture2D(uFrom, vUv - vec2(uTexel.x, 0)).rgb + texture2D(uFrom, vUv + vec2(0, uTexel.y)).rgb + texture2D(uFrom, vUv - vec2(0, uTexel.y)).rgb) * 2.0;
        c += texture2D(uFrom, vUv + uTexel).rgb + texture2D(uFrom, vUv - uTexel).rgb + texture2D(uFrom, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(uFrom, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
        gl_FragColor = vec4(c / 16.0, 1.0);
      }`);
  }

  get texture() { return this.chain[0].texture; }

  resize(width: number, height: number) {
    this.chain.forEach((t, i) => t.setSize(Math.max(2, Math.round(width / 4 / 2 ** i)), Math.max(2, Math.round(height / 4 / 2 ** i))));
  }

  render(gl: WebGLRenderer, scene: Texture, width: number, height: number) {
    const { chain, down, up, quad } = this, auto = gl.autoClear;
    gl.autoClear = false;
    const pass = (m: ShaderMaterial, from: Texture, w: number, h: number, to: WebGLRenderTarget) => {
      m.uniforms.uFrom.value = from; m.uniforms.uTexel.value.set(1 / w, 1 / h);
      quad.material = m;
      gl.setRenderTarget(to); quad.render(gl);
    };
    chain.forEach((to, i) => {
      down.uniforms.uFirst.value = i ? 0 : 1;
      if (i) pass(down, chain[i - 1].texture, chain[i - 1].width, chain[i - 1].height, to); else pass(down, scene, width, height, to);
    });
    for (let i = chain.length - 1; i > 0; i--) pass(up, chain[i].texture, chain[i].width, chain[i].height, chain[i - 1]);
    gl.autoClear = auto;
  }
}
