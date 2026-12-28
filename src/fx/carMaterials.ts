import { AdditiveBlending, CylinderGeometry, DoubleSide, type Matrix4, MultiplyBlending, PlaneGeometry, ShaderMaterial } from 'three';
import { VEHICLE_SPEC as SPEC } from '../vehicle/VehicleSpec';
import type { NoiseTextures } from '../world/noiseTextures';

/** Nitro flame for instanced cones, one per exhaust tip. */
export function exhaustFlame(noise: NoiseTextures) {
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uPower: { value: 0 }, uNoise: { value: noise.detail } },
    vertexShader: 'varying vec2 vUv; uniform float uPower; void main(){ vUv = uv; vec3 p = position; p.z *= uPower; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform float uTime, uPower; uniform sampler2D uNoise;
      void main() {
        float t = 1.0 - vUv.y; // 0 at the pipe, 1 at the tip
        float n = texture2D(uNoise, vec2(vUv.x * 0.5, t * 0.35 - uTime * 2.6)).b;
        float body = smoothstep(1.0, 0.05, t + (n - 0.5) * 0.9);
        vec3 c = mix(vec3(0.25, 0.55, 2.6), vec3(2.8, 0.9, 0.22), smoothstep(0.12, 0.75, t));
        c = mix(vec3(2.6, 2.7, 3.2), c, smoothstep(0.0, 0.16, t));
        gl_FragColor = vec4(c * body * uPower * 1.5, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return { material, geometry: new CylinderGeometry(0.006, 0.042, 1.15, 10, 6, true).rotateX(-Math.PI / 2).translate(0, 0, -0.575) };
}

/** Soft contact shadow: grounds a car where shadow maps are too coarse or switched off. */
export function contactShadow() {
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: MultiplyBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\ngl_Position = projectionMatrix * modelViewMatrix * p; }',
    fragmentShader: 'varying vec2 vUv; void main(){ vec2 d = max(abs(vUv) - vec2(0.42, 0.62), 0.0) / vec2(0.58, 0.38); float a = smoothstep(1.0, 0.0, length(d)); gl_FragColor = vec4(vec3(1.0 - 0.8 * a), 1.0); }',
  });
  return { material, geometry: new PlaneGeometry(2.7, 5.4).rotateX(-Math.PI / 2).translate(0, 0.025, 0) };
}

/**
 * Places the contact shadow, relative to the car, on the plane through its four tyres. The body squats,
 * dives and leans; a shadow that moved with it would sink into the road.
 */
export function layOnRoad(matrix: Matrix4, wheels: readonly { offset: number }[]) {
  const [fl, fr, rl, rr] = wheels.map((w) => w.offset);
  const alongX = (fl + rl - fr - rr) / 2 / SPEC.trackWidth, alongZ = (fl + fr - rl - rr) / 2 / SPEC.wheelBase;
  // Angles are small, so a shear is as good as a rotation and keeps the outline exact from above.
  return matrix.set(1, 0, 0, 0, alongX, 1, alongZ, (fl + fr + rl + rr) / 4, 0, 0, 1, 0, 0, 0, 0, 1);
}
