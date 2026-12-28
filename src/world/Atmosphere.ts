import {
  BackSide, Color, CubeCamera, CubeTexture, FogExp2, HalfFloatType, HemisphereLight,
  LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, ShaderChunk,
  ShaderMaterial, SphereGeometry, Texture, Vector3, WebGLCubeRenderTarget, WebGLRenderer,
} from 'three';
import { Cascades, type CascadeSpec } from '../fx/Cascades';
import { createNoise3D } from '../fx/noise3d';
import type { TrackDefinition } from '../track/TrackDefinition';

const vec = (v: Vector3 | Color) => {
  const [a, b, c] = v.toArray();
  return `vec3(${a.toFixed(5)}, ${b.toFixed(5)}, ${c.toFixed(5)})`;
};

/** Linear-light palette for golden hour. One place to art-direct the whole mood. */
const PALETTE = {
  zenith: new Color(0.075, 0.2, 0.47),
  horizon: new Color(0.47, 0.42, 0.47),
  horizonSun: new Color(1.15, 0.56, 0.24),
  sun: new Color(1.0, 0.66, 0.36),
};

export class Atmosphere {
  readonly sunDirection: Vector3;
  readonly sunColor = PALETTE.sun.clone().multiplyScalar(5.2);
  readonly shadows: Cascades;
  environment: Texture | null = null;
  /** GLSL: `vec3 horizonColor(vec3 dir)` and `vec3 skyColor(vec3 dir)`, shared by sky, fog and sea. */
  readonly glsl: string;

  constructor(private readonly scene: Scene, def: TrackDefinition, cascades: CascadeSpec[]) {
    const az = (def.sun.azimuth * Math.PI) / 180, el = (def.sun.elevation * Math.PI) / 180;
    this.sunDirection = new Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    this.glsl = /* glsl */ `
      const vec3 SUN_DIR = ${vec(this.sunDirection)};
      vec3 horizonColor(vec3 d) {
        float a = max(dot(normalize(vec3(d.x, 0.0001, d.z)), normalize(vec3(SUN_DIR.x, 0.0, SUN_DIR.z))), 0.0);
        return mix(${vec(PALETTE.horizon)}, ${vec(PALETTE.horizonSun)}, pow(a, 5.0) * 0.85);
      }
      vec3 skyColor(vec3 d) {
        float h = max(d.y, 0.0);
        vec3 c = mix(horizonColor(d), ${vec(PALETTE.zenith)}, 1.0 - exp(-h * 3.6));
        float s = max(dot(d, SUN_DIR), 0.0);
        return c + ${vec(PALETTE.sun)} * (pow(s, 14.0) * 0.2 + pow(s, 120.0) * 0.8);
      }`;
    this.patchFog();
    scene.fog = new FogExp2(PALETTE.horizon.getHex(), 0.00036);

    this.shadows = new Cascades(scene, this.sunDirection, PALETTE.sun, 5.2, cascades);
    scene.add(new HemisphereLight(new Color(0.5, 0.6, 0.85), new Color(0.42, 0.33, 0.26), 0.55));
  }

  /** Distance haze that warms towards the sun, replacing Three's flat fog for every built-in material. */
  private patchFog() {
    ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\nvarying float vFogDepth;\nvarying vec3 vFogDir;\n#endif';
    ShaderChunk.fog_vertex = `#ifdef USE_FOG
      vFogDepth = -mvPosition.z;
      vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
    #endif`;
    ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
      varying float vFogDepth;
      varying vec3 vFogDir;
      uniform float fogDensity;
      ${this.glsl}
      vec3 applyHaze(vec3 c, float depth, vec3 dir) {
        float f = 1.0 - exp(-fogDensity * fogDensity * depth * depth);
        return mix(c, horizonColor(normalize(dir)) * 0.92, f);
      }
    #endif`;
    ShaderChunk.fog_fragment = '#ifdef USE_FOG\ngl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vFogDepth, vFogDir);\n#endif';
  }

  /** Renders the sky once into a cube map: cheap background, and the source of every reflection. */
  bake(renderer: WebGLRenderer, size: number) {
    const puffs = createNoise3D(64);
    const material = new ShaderMaterial({
      side: BackSide, depthWrite: false, fog: false, uniforms: { uNoise: { value: puffs } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        varying vec3 vDir; uniform sampler3D uNoise;
        ${this.glsl}
        // Fair-weather clouds in a layer between 1.1 and 2.3 km up. Positions in km.
        const float LOW = 1.1, HIGH = 2.3;
        float cloudAt(vec3 p) {
          float h = (p.y - LOW) / (HIGH - LOW);
          if (h < 0.0 || h > 1.0) return 0.0;
          float banks = texture(uNoise, vec3(p.xz * 0.045, 0.31)).r, shape = texture(uNoise, p * vec3(0.15, 0.22, 0.15)).r;
          float d = shape * 0.62 + texture(uNoise, p * 0.47 + 0.2).r * 0.26 + texture(uNoise, p * 1.55).r * 0.12;
          // Flat below, heaped above, and none at all between the banks.
          d -= 0.575 - (banks - 0.5) * 0.62 + 0.26 * h * h + 0.35 * (1.0 - smoothstep(0.0, 0.09, h));
          return clamp(d * 9.0, 0.0, 1.0);
        }
        vec4 clouds(vec3 d, float jitter) {
          if (d.y < 0.02) return vec4(0.0, 0.0, 0.0, 1.0);
          float a = LOW / d.y, b = min(HIGH / d.y, a + 9.0), len = (b - a) / 44.0, through = 1.0; vec3 sum = vec3(0.0);
          float s = max(dot(d, SUN_DIR), 0.0), silver = 0.55 + 2.6 * pow(s, 10.0) + 0.5 * pow(s, 2.0);
          for (int i = 0; i < 44; i++) {
            vec3 p = d * (a + (float(i) + jitter) * len);
            float dense = cloudAt(p);
            if (dense < 0.01) continue;
            float shade = 0.0;
            for (int j = 1; j <= 6; j++) shade += cloudAt(p + SUN_DIR * 0.055 * float(j * j) * 0.5) * float(j) * 0.055;
            float h = (p.y - LOW) / (HIGH - LOW), step_ = exp(-dense * len * 11.0);
            // Light that bounced about inside reaches farther than the straight ray.
            vec3 lit = vec3(1.0, 0.70, 0.43) * 2.35 * silver * (exp(-shade * 7.0) * 0.75 + exp(-shade * 1.6) * 0.30) + mix(vec3(0.24, 0.25, 0.33), vec3(0.42, 0.48, 0.64), h);
            sum += through * (1.0 - step_) * lit; through *= step_;
            if (through < 0.02) break;
          }
          return vec4(sum, through);
        }
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 7; i++) { s += a * noise(p); p = p * 2.07 + 11.3; a *= 0.5; } return s; }
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          if (d.y > 0.0) {
            // Ice clouds, thin and combed out by the wind, high above the heaped ones.
            vec2 p = d.xz / (d.y + 0.16);
            float streak = smoothstep(0.46, 0.90, fbm(p * vec2(0.55, 1.7) + 4.0 + fbm(p * 0.7) * 0.9)), s = max(dot(d, SUN_DIR), 0.0);
            c = mix(c, mix(vec3(0.90, 0.72, 0.64), vec3(1.65, 0.95, 0.50), pow(s, 4.0)) * 0.85, streak * 0.36 * smoothstep(0.015, 0.16, d.y));
            vec4 heap = clouds(d, hash(gl_FragCoord.xy) * 0.7);
            // Far banks sink into the haze over the horizon.
            float clear = smoothstep(0.03, 0.20, d.y);
            c = mix(c, c * heap.a + heap.rgb, clear);
          }
          float s = dot(d, SUN_DIR);
          c += vec3(1.0, 0.75, 0.45) * smoothstep(0.99925, 0.99965, s) * 45.0;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const bakeScene = new Scene();
    const dome = new Mesh(new SphereGeometry(50, 48, 32), material);
    bakeScene.add(dome);
    const target = new WebGLCubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
    new CubeCamera(0.1, 100, target).update(renderer, bakeScene);
    this.scene.background = target.texture as CubeTexture;

    // Reflections additionally need dark ground below the horizon, or cars look like they float in sky.
    const ground = new Mesh(new PlaneGeometry(400, 400), new MeshBasicMaterial({ color: new Color(0.085, 0.07, 0.062), fog: false }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.9;
    bakeScene.add(ground);
    const pmrem = new PMREMGenerator(renderer);
    this.environment = pmrem.fromScene(bakeScene, 0, 0.1, 100).texture;
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.85;
    pmrem.dispose(); puffs.dispose(); material.dispose(); dome.geometry.dispose(); ground.geometry.dispose();
  }
}
