import { type Color, type DepthTexture, HalfFloatType, LinearFilter, Matrix4, type PerspectiveCamera, RGBAFormat, ShaderMaterial, type Texture, Vector2, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Cascades } from './Cascades';
import { createNoise3D } from './noise3d';
import { DITHER, SCREEN } from './shaders';
import type { SmokeVolume } from './SmokeVolume';

/** A stretch of road with dusty air: points along its middle, half its width, and its height. */
export interface DustyRoom { path: Vector3[]; half: number; high: number }

export interface VolumeQuality { /** Share of the frame's resolution. */ scale: number; raySteps: number; smokeSteps: number }

/**
 * Light in the air. For every pixel a ray is walked from the eye into the scene. Along the way it asks the
 * sun's shadow maps whether that point is lit, which draws beams between buildings, trees and columns,
 * and it gathers tyre smoke from the density grid, shaded by the sun, the sky and the smoke itself.
 *
 * Result: light added in RGB, share of the scene that still gets through in A.
 */
export class Volumetrics {
  readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  private readonly rough = this.target.clone();
  private readonly march: ShaderMaterial;
  private readonly smooth: ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private time = 0;

  constructor(private readonly quality: VolumeQuality, private readonly cascades: Cascades, private readonly smoke: SmokeVolume, sunDirection: Vector3, sunColor: Color, private readonly dust: DustyRoom) {
    this.march = new ShaderMaterial({
      depthTest: false, depthWrite: false,
      defines: { RAYS: quality.raySteps, PUFFS: quality.smokeSteps, BENDS: dust.path.length },
      uniforms: {
        uDepth: { value: null }, uUnproject: { value: new Matrix4() }, uEye: { value: new Vector3() }, uSun: { value: sunDirection }, uSunColor: { value: sunColor },
        uMapA: { value: null }, uMapB: { value: null }, uToA: { value: new Matrix4() }, uToB: { value: new Matrix4() },
        uNoise: { value: createNoise3D() }, uTime: { value: 0 }, uDust: { value: dust.path }, uRoom: { value: new Vector2(dust.half, dust.high) }, uDusty: { value: 0 },
        uSmoke: { value: smoke.texture }, uSmokeOn: { value: 0 }, uOrigin: { value: smoke.origin }, uGrid: { value: smoke.size }, uMin: { value: smoke.min }, uMax: { value: smoke.max },
      },
      vertexShader: SCREEN,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uDepth; uniform mat4 uUnproject, uToA, uToB; uniform vec3 uEye, uSun, uSunColor, uOrigin, uGrid, uMin, uMax, uDust[BENDS]; uniform vec2 uRoom;
        uniform sampler2DShadow uMapA, uMapB; uniform sampler3D uNoise, uSmoke; uniform float uTime, uSmokeOn, uDusty;
        ${DITHER}
        float sunAt(vec3 p) {
          vec3 a = (uToA * vec4(p, 1.0)).xyz;
          vec3 b = (uToB * vec4(p, 1.0)).xyz;
          float lit = 1.0;
          if (max(abs(a.x - 0.5), abs(a.y - 0.5)) < 0.49) lit = textureLod(uMapA, vec3(a.xy, a.z - 0.0008), 0.0);
          else if (max(abs(b.x - 0.5), abs(b.y - 0.5)) < 0.49) lit = textureLod(uMapB, vec3(b.xy, b.z - 0.0008), 0.0);
          return lit;
        }
        float dustAt(vec3 p) {
          float best = 1e4, base = 0.0;
          for (int i = 0; i < BENDS - 1; i++) {
            vec3 a = uDust[i], b = uDust[i + 1]; float k = clamp(dot(p.xz - a.xz, b.xz - a.xz) / dot(b.xz - a.xz, b.xz - a.xz), 0.0, 1.0);
            float d = distance(p.xz, mix(a.xz, b.xz, k));
            if (d < best) { best = d; base = mix(a.y, b.y, k); }
          }
          return (1.0 - smoothstep(uRoom.x - 1.5, uRoom.x + 1.0, best)) * step(p.y - base, uRoom.y);
        }
        vec2 smokeAt(vec3 p) {
          vec2 d = textureLod(uSmoke, (p - uOrigin) / uGrid, 0.0).rg;
          if (d.r + d.g < 0.004) return vec2(0.0);
          // The grid holds the bulk of the cloud; noise carves billows into it.
          float n = textureLod(uNoise, p * 0.24 - vec3(0.0, uTime * 0.05, 0.0), 0.0).r * 0.62 + textureLod(uNoise, p * 0.83 + vec3(uTime * 0.03, -uTime * 0.13, 0.0), 0.0).r * 0.38;
          float body = clamp((n - 0.5) * 2.6 + 0.35 + (d.r + d.g) * 1.1, 0.0, 1.15);
          return d * body * body;
        }
        void main() {
          float depth = textureLod(uDepth, vUv, 0.0).r;
          vec4 far = uUnproject * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          vec3 ray = far.xyz / far.w - uEye;
          float reach = length(ray); ray /= reach;
          float grain = dither(gl_FragCoord.xy), toSun = dot(ray, uSun);

          // ---- beams: haze that only glows where the sun reaches it
          float end = min(reach, mix(190.0, 85.0, uDusty)), g = 0.74;
          float phase = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * toSun, 1.5)) + 0.05;
          vec2 beams = vec2(0.0);
          for (int i = 0; i < RAYS; i++) {
            float t = (float(i) + grain) / float(RAYS), d = end * t * t, dt = 2.0 * end * (t + 0.02) / float(RAYS);
            vec3 p = uEye + ray * d;
            float inDust = uDusty > 0.5 ? dustAt(p) : 0.0;
            float air = (0.62 + 0.76 * textureLod(uNoise, p * vec3(0.021, 0.045, 0.021) + vec3(uTime * 0.006), 0.0).r);
            beams += sunAt(p) * dt * air * vec2(1.0, inDust);
          }
          // Dust scatters light every way, so its beams show from any side; clean air glows only towards the sun.
          vec3 light = uSunColor * (beams.x * phase * 0.0021 + beams.y * (phase + 0.10) * 0.036);

          // ---- tyre smoke and dust
          float through = 1.0; vec3 glow = vec3(0.0);
          if (uSmokeOn > 0.5) {
            vec3 inv = 1.0 / (ray + vec3(1e-6)), a = (uMin - uEye) * inv, b = (uMax - uEye) * inv, lo = min(a, b), hi = max(a, b);
            float t0 = max(max(max(lo.x, lo.y), lo.z), 0.15), t1 = min(min(min(hi.x, hi.y), hi.z), reach);
            if (t1 > t0) {
              float dt = (t1 - t0) / float(PUFFS), forward = 0.55 + 1.9 * pow(max(toSun, 0.0), 4.0);
              for (int i = 0; i < PUFFS; i++) {
                vec3 p = uEye + ray * (t0 + (float(i) + grain) * dt);
                vec2 s = smokeAt(p);
                float d = s.r + s.g;
                if (d > 0.004 && through > 0.02) {
                // How much smoke lies between here and the sun, and above.
                float shade = textureLod(uSmoke, (p + uSun * 0.45 - uOrigin) / uGrid, 0.0).r * 0.55 + textureLod(uSmoke, (p + uSun * 1.2 - uOrigin) / uGrid, 0.0).r * 0.9;
                float above = textureLod(uSmoke, (p + vec3(0.0, 0.6, 0.0) - uOrigin) / uGrid, 0.0).r;
                vec3 lit = uSunColor * sunAt(p) * (exp(-shade * 3.6) * 0.85 + 0.15 * exp(-shade * 0.9)) * forward * 0.30
                  + vec3(0.40, 0.44, 0.58) * exp(-above * 1.5) * 0.62 + vec3(0.16, 0.12, 0.09);
                vec3 tone = mix(vec3(0.86, 0.85, 0.84), vec3(0.50, 0.37, 0.24), s.g / d);
                float stop = exp(-d * dt * 7.5);
                glow += through * (1.0 - stop) * tone * lit;
                through *= stop;
                }
              }
            }
          }
          gl_FragColor = vec4(light * mix(through, 1.0, 0.3) + glow, through);
        }`,
    });
    this.smooth = new ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { uFrom: { value: null }, uDepth: { value: null }, uTexel: { value: new Vector2() }, uRange: { value: new Vector2() } },
      vertexShader: SCREEN,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D uFrom, uDepth; uniform vec2 uTexel, uRange;
        float away(vec2 uv) { float z = textureLod(uDepth, uv, 0.0).r * 2.0 - 1.0; return 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x)); }
        void main() {
          // Averages the dither pattern away without bleeding over outlines.
          float here = away(vUv), total = 0.0; vec4 sum = vec4(0.0);
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 uv = vUv + vec2(x, y) * uTexel * 1.35;
            float w = 1.0 / (0.02 + abs(away(uv) - here) / here);
            sum += textureLod(uFrom, uv, 0.0) * w; total += w;
          }
          gl_FragColor = sum / total;
        }`,
    });
  }

  resize(width: number, height: number) {
    const { scale } = this.quality;
    for (const t of [this.target, this.rough]) t.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  }

  render(gl: WebGLRenderer, camera: PerspectiveCamera, depth: DepthTexture, unproject: Matrix4, dt: number) {
    const [a, b] = this.cascades.wide(), u = this.march.uniforms, s = this.smooth.uniforms;
    if (!a.map || !b.map) return;
    this.time += dt;
    u.uDepth.value = depth; u.uUnproject.value = unproject; u.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    u.uMapA.value = a.map as Texture; u.uMapB.value = b.map as Texture; u.uToA.value = a.matrix; u.uToB.value = b.matrix;
    u.uDusty.value = +this.dust.path.some((p) => p.distanceTo(camera.position) < 60);
    u.uTime.value = this.time; u.uSmokeOn.value = +this.smoke.active;
    this.quad.material = this.march;
    gl.setRenderTarget(this.rough); this.quad.render(gl);
    s.uFrom.value = this.rough.texture; s.uDepth.value = depth;
    s.uTexel.value.set(1 / this.target.width, 1 / this.target.height); s.uRange.value.set(camera.near, camera.far);
    this.quad.material = this.smooth;
    gl.setRenderTarget(this.target); this.quad.render(gl);
  }
}
