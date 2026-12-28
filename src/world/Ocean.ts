import { type DataTexture, Mesh, PlaneGeometry, ShaderMaterial, type Scene } from 'three';
import type { Ripples } from '../fx/Ripples';
import type { Atmosphere } from './Atmosphere';
import type { NoiseTextures } from './noiseTextures';
import { WORLD } from './Terrain';

/**
 * The sea: long swells and chop as moving waves with crests, and on top of them the ripples solved by
 * RippleField. Light is mirrored, scattered in the water and broken into foam by the same slopes.
 */
export class Ocean {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;

  constructor(atmosphere: Atmosphere, noise: NoiseTextures, heightMap: DataTexture, scene: Scene, ripples: Ripples) {
    this.material = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uWaves: { value: noise.normals }, uHeight: { value: heightMap }, uRipples: { value: ripples.open.texture },
        uFog: { value: (scene.fog as unknown as { density: number }).density },
      },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        varying vec3 vW;
        uniform float uTime, uFog; uniform sampler2D uWaves, uHeight, uRipples;
        ${atmosphere.glsl}
        // Slope and height of one travelling wave with sharp crests.
        vec3 wave(vec2 p, vec2 dir, float len, float amp) {
          float k = 6.28318 / len, a = dot(p, dir) * k - uTime * sqrt(9.81 * k), s = sin(a) * 0.5 + 0.5;
          return vec3(dir * k * amp * s * cos(a) * 2.0, amp * (s * s - 0.4));
        }
        void main() {
          vec3 toEye = cameraPosition - vW; float dist = length(toEye); vec3 V = toEye / dist;
          vec2 p = vW.xz;
          vec2 n = (texture2D(uWaves, p * 0.0125 + uTime * vec2(0.010, 0.006)).xy - 0.5) * 0.9
                 + (texture2D(uWaves, p * 0.041 - uTime * vec2(0.016, 0.011)).xy - 0.5) * 0.9
                 + (texture2D(uWaves, p * 0.0021 + uTime * 0.0012).xy - 0.5) * 0.7;
          // Far waves average out; flattening them avoids shimmer at the horizon.
          n *= mix(0.46, 0.16, smoothstep(60.0, 1500.0, dist));
          vec2 bent = p + (texture2D(uWaves, p * 0.004).xy - 0.5) * 22.0;
          vec3 sea = wave(bent, vec2(0.28, -0.96), 31.0, 0.42) + wave(bent, vec2(-0.42, -0.91), 17.0, 0.22) + wave(bent, vec2(0.71, -0.70), 9.3, 0.11) + wave(bent, vec2(-0.05, -1.0), 5.1, 0.055);
          n += sea.xy * mix(1.0, 0.1, smoothstep(80.0, 900.0, dist));
          float near = 1.0 - smoothstep(30.0, 260.0, dist);
          n += (texture2D(uRipples, p / 16.0).xy + texture2D(uRipples, p.yx / 7.3).yx * 0.7) * 0.9 * near;
          vec3 N = normalize(vec3(n.x, 1.0, n.y));
          vec2 uv = (p - vec2(${WORLD.minX}.0, ${WORLD.minZ}.0)) / vec2(${WORLD.maxX - WORLD.minX}.0, ${WORLD.maxZ - WORLD.minZ}.0);
          float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
          float depth = mix(16.0, max(-texture2D(uHeight, uv).r, 0.0), inside);
          vec3 deep = vec3(0.008, 0.062, 0.105), shallow = vec3(0.045, 0.250, 0.240);
          vec3 body = mix(shallow, deep, 1.0 - exp(-depth * 0.32));
          vec3 R = reflect(-V, N); R.y = abs(R.y);
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          vec3 c = mix(body, min(skyColor(R), vec3(1.6)), fres * 0.72);
          // Sun shining through the backs of the waves.
          c += vec3(0.02, 0.16, 0.13) * max(sea.z + 0.15, 0.0) * (0.4 + 1.2 * pow(max(dot(-V, SUN_DIR), 0.0), 2.0)) * (1.0 - smoothstep(200.0, 900.0, dist));
          float spec = pow(max(dot(R, SUN_DIR), 0.0), 420.0) * 9.0 + pow(max(dot(R, SUN_DIR), 0.0), 60.0) * 0.45;
          c += vec3(1.0, 0.66, 0.36) * spec;
          // Two bands of foam roll up the beach.
          float swell = texture2D(uWaves, p * 0.022 + uTime * 0.01).a;
          float band = sin(depth * 3.4 + uTime * 1.1 + swell * 9.0);
          float foam = smoothstep(1.5, 0.0, depth) * smoothstep(0.35, 0.95, band) + smoothstep(0.28, 0.0, depth);
          foam *= smoothstep(0.35, 0.6, texture2D(uWaves, p * 0.11).a + 0.12) * inside;
          c = mix(c, vec3(0.85, 0.76, 0.70), clamp(foam, 0.0, 0.85));
          float f = 1.0 - exp(-uFog * uFog * dist * dist * 0.10);
          gl_FragColor = vec4(mix(c, horizonColor(-V) * 0.92, f), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(14000, 14000), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, 0, 0);
  }

  update(dt: number) {
    this.material.uniforms.uTime.value += dt;
  }
}
