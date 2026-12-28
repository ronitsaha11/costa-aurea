import { DepthTexture, HalfFloatType, Matrix4, NoToneMapping, type Object3D, PCFShadowMap, type PerspectiveCamera, type Scene, ShaderMaterial, SRGBColorSpace, UnsignedIntType, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { AdaptiveResolution } from './AdaptiveResolution';
import { Bloom } from './Bloom';
import type { HeatHaze } from './HeatHaze';
import { ObjectVelocity } from './ObjectVelocity';
import type { Quality } from './quality';
import { DITHER, SCREEN } from './shaders';
import type { Volumetrics } from './Volumetrics';

const EXPOSURE = 0.92;

/** What the outdoor scene adds to a plain picture. */
export interface AirEffects { volumetrics: Volumetrics; haze: HeatHaze }

/**
 * Owns the canvas and draws a frame:
 *
 * 1. the scene in high dynamic range, with its depth
 * 2. how far each car moved on screen (ObjectVelocity)
 * 3. how hot air bends the picture (HeatHaze)
 * 4. sunbeams and smoke, at lower resolution (Volumetrics)
 * 5. glow (Bloom)
 * 6. one last pass that bends, motion-blurs, combines, tone-maps and grades it all
 */
export class Renderer {
  readonly gl: WebGLRenderer;
  /** Share of a 1/60 s frame the shutter stays open: the strength of the motion blur. 0 turns it off. */
  shutter = 0;
  /** What to draw: the track or the showroom. */
  scene!: Scene;
  /** Off for scenes without weather, such as the showroom. */
  air = true;
  private readonly main: WebGLRenderTarget;
  private readonly velocity = new ObjectVelocity();
  private readonly bloom: Bloom;
  private readonly final: ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly adaptive = new AdaptiveResolution();
  private readonly size = new Vector2();
  private readonly pixels = new Vector2();
  private camera!: PerspectiveCamera;
  private effects!: AirEffects;
  private readonly unproject = new Matrix4();
  private readonly project = new Matrix4();
  private readonly projectBefore = new Matrix4();
  private readonly eye = new Vector3();
  private readonly eyeBefore = new Vector3(Infinity, 0, 0);

  constructor(canvas: HTMLCanvasElement, readonly quality: Quality) {
    this.gl = new WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance', stencil: false });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = PCFShadowMap;
    this.gl.info.autoReset = false;
    this.main = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: quality.msaa, depthTexture: new DepthTexture(4, 4, UnsignedIntType) });
    this.bloom = new Bloom(quality.bloomLevels);
    this.final = new ShaderMaterial({
      depthTest: false, depthWrite: false,
      defines: { TAPS: quality.blurTaps },
      uniforms: {
        uScene: { value: this.main.texture }, uDepth: { value: this.main.depthTexture }, uVelocity: { value: this.velocity.target.texture }, uBloom: { value: this.bloom.texture },
        uAir: { value: null }, uAirSize: { value: new Vector2(1, 1) }, uAirOn: { value: 0 }, uHaze: { value: null }, uHazeOn: { value: 0 },
        uBlur: { value: 0 }, uThen: { value: new Matrix4() }, uExposure: { value: EXPOSURE }, uRange: { value: new Vector2() },
      },
      vertexShader: SCREEN,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uScene, uDepth, uVelocity, uBloom, uAir, uHaze; uniform vec2 uAirSize, uRange; uniform float uAirOn, uHazeOn, uBlur, uExposure; uniform mat4 uThen;
        ${DITHER}
        float away(float d) { return 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - (d * 2.0 - 1.0) * (uRange.y - uRange.x)); }
        vec3 aces(vec3 v) {
          v = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v;
          v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
          return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * v, 0.0, 1.0);
        }
        void main() {
          vec2 uv = vUv;
          if (uHazeOn > 0.5) uv = clamp(uv + texture2D(uHaze, uv).xy, 0.001, 0.999);
          float depth = texture2D(uDepth, uv).r;
          vec3 c;
          if (uBlur > 0.001) {
            // Cars carry their own movement; everything else is still, so only the camera moved.
            vec4 own = texture2D(uVelocity, uv);
            vec4 then = uThen * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
            vec2 v = (own.z > 0.5 ? own.xy : uv - (then.xy / then.w * 0.5 + 0.5)) * uBlur;
            float len = length(v);
            v *= min(1.0, 0.05 / max(len, 1e-5)); len = min(len, 0.05);
            float grain = dither(gl_FragCoord.xy), total = 0.0;
            c = vec3(0.0);
            for (int i = 0; i < TAPS; i++) {
              vec2 p = clamp(uv + v * ((float(i) + grain) / float(TAPS) - 0.5), 0.001, 0.999);
              // Scenery must not drag a car that is standing still on screen along with it.
              vec4 o = texture2D(uVelocity, p);
              float w = own.z > 0.5 ? 1.0 : 1.0 - o.z * step(length(o.xy) * uBlur, len * 0.6);
              c += texture2D(uScene, p).rgb * w; total += w;
            }
            c = total > 0.0 ? c / total : texture2D(uScene, uv).rgb;
          } else c = texture2D(uScene, uv).rgb;

          if (uAirOn > 0.5) {
            // Enlarge the small buffer without smearing beams and smoke over nearer outlines.
            float here = away(depth), total = 0.0; vec4 air = vec4(0.0);
            vec2 g = uv * uAirSize - 0.5, f = fract(g), at = (floor(g) + 0.5) / uAirSize;
            for (int i = 0; i < 4; i++) {
              vec2 o = vec2(i & 1, i >> 1), q = at + o / uAirSize;
              float w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y) / (0.03 + abs(away(textureLod(uDepth, q, 0.0).r) - here) / here) + 1e-5;
              air += textureLod(uAir, q, 0.0) * w; total += w;
            }
            air /= total;
            c = c * air.a + air.rgb;
          }
          c += texture2D(uBloom, uv).rgb * 0.20;

          vec2 d = vUv - vec2(0.5, 0.46);
          c = aces(c * uExposure / 0.6);
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(vec3(l), c, 1.1);
          c = mix(c, c * mix(vec3(0.96, 1.0, 1.03), vec3(1.03, 1.0, 0.96), smoothstep(0.0, 0.6, l)), 0.75);
          c *= 1.0 - smoothstep(0.16, 0.75, dot(d, d)) * 0.42;
          c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
          c += (fract(sin(dot(gl_FragCoord.xy, vec2(41.3, 289.1))) * 7919.7) - 0.5) / 255.0;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.quad = new FullScreenQuad(this.final);
  }

  /** `movers` hold the cars. */
  attach(scene: Scene, camera: PerspectiveCamera, effects: AirEffects) {
    this.scene = scene; this.camera = camera; this.effects = effects;
    this.resize(this.size.x || 4, this.size.y || 4);
  }

  render(dt: number, movers: Object3D[] = []) {
    const { gl, camera, main, final: { uniforms: u }, effects: { volumetrics, haze } } = this, depth = main.depthTexture as DepthTexture;
    gl.info.reset();
    gl.setRenderTarget(main);
    gl.setClearColor(0, 1);
    gl.render(this.scene, camera);

    this.project.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.unproject.copy(this.project).invert();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    // After a cut there is no movement to blur.
    if (this.eye.distanceToSquared(this.eyeBefore) > 100) this.projectBefore.copy(this.project);
    const blur = this.air && dt > 0 ? (this.shutter / 60) / Math.max(dt, 1 / 240) : 0;
    if (blur > 0.001) {
      this.velocity.track(movers);
      this.velocity.render(gl, camera, depth, this.projectBefore);
    }
    if (this.air) {
      haze.render(gl, camera, depth, dt);
      volumetrics.render(gl, camera, depth, this.unproject, dt);
    }
    this.bloom.render(gl, main.texture, main.width, main.height);

    u.uBlur.value = blur; u.uThen.value.multiplyMatrices(this.projectBefore, this.unproject);
    u.uAirOn.value = +this.air; u.uAir.value = volumetrics.target.texture; u.uAirSize.value.set(volumetrics.target.width, volumetrics.target.height);
    u.uHazeOn.value = +(this.air && haze.active); u.uHaze.value = haze.target.texture;
    u.uRange.value.set(camera.near, camera.far);
    gl.setRenderTarget(null);
    this.quad.render(gl);
    this.projectBefore.copy(this.project); this.eyeBefore.copy(this.eye);
  }

  resize(width: number, height: number) {
    this.size.set(width, height);
    this.gl.setPixelRatio(Math.min(devicePixelRatio, this.quality.maxPixelRatio) * this.adaptive.scale);
    this.gl.setSize(width, height, false);
    const { x, y } = this.gl.getDrawingBufferSize(this.pixels);
    this.main.setSize(x, y);
    // Movement is smooth, so half the resolution is plenty.
    this.velocity.target.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
    this.bloom.resize(x, y);
    if (!this.effects) return;
    this.effects.haze.target.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
    this.effects.volumetrics.resize(x, y);
  }

  /** Trades resolution for smoothness; call once per displayed frame while driving. */
  adapt(frameSeconds: number) {
    if (this.adaptive.update(frameSeconds)) this.resize(this.size.x, this.size.y);
  }

  get resolutionScale() { return this.adaptive.scale; }
}
