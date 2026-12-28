import type { Material } from 'three';
import { extend } from './shaders';

/** Reads `aRest`: the point on the car, in metres, so flakes stay put on the panel however it moves. */
export const FLAKE_ATTRIBUTE = 'aRest';

/**
 * Metallic car paint in three layers. Underneath, colour with thousands of tiny mirrors, each tilted its
 * own way, that flash as the car or the light turns. Above, a smooth clear coat with sharp reflections of
 * its own (Three's clear coat, which keeps the unbroken surface). Between the two, colour that deepens
 * towards the edges, as light travels further through the lacquer.
 *
 * `flakes` is 0 for solid paint and 1 for a strong metallic.
 */
export function flakePaint(material: Material, flakes: { value: number }) {
  return extend(material, 'flakes', (shader) => {
    shader.uniforms.uFlakes = flakes;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 ${FLAKE_ATTRIBUTE}; varying vec3 vRest;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRest = ${FLAKE_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vRest; uniform float uFlakes;
        vec3 flakeHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
        // One layer of flakes with cells of size s: tilt in xyz, presence in w.
        vec4 flakeLayer(vec3 p, float s) {
          vec3 q = p / s, id = floor(q), a = flakeHash(id), b = flakeHash(id + 71.7);
          float inside = 1.0 - smoothstep(0.30, 0.48, length(q - id - 0.5 + (a - 0.5) * 0.35));
          return vec4(b * 2.0 - 1.0, inside * step(0.34, a.x));
        }`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        // Flakes are always about a pixel and a half wide: real ones would vanish or shimmer with distance.
        float grainSize = max(length(fwidth(vRest)) * 0.95, 0.0008), octave = log2(grainSize), whole = floor(octave), between = octave - whole;
        vec4 flakeA = flakeLayer(vRest, exp2(whole)), flakeB = flakeLayer(vRest + 3.7, exp2(whole + 1.0));
        float flakeFade = uFlakes * (1.0 - smoothstep(0.012, 0.05, grainSize));
        vec4 flake = mix(flakeA, flakeB, step(fract(dot(floor(vRest / exp2(whole)), vec3(0.37, 0.61, 0.17))), between));
        vec3 flakeNormal = normalize(normal + flake.xyz * 0.42);
        normal = normalize(mix(normal, flakeNormal, flake.w * flakeFade * 0.38));
        // Colour travel: bright and clean face-on, deep and saturated at the edges.
        float facing = clamp(dot(nonPerturbedNormal, normalize(vViewPosition)), 0.0, 1.0);
        diffuseColor.rgb *= mix(0.55, 1.12, facing) * mix(vec3(1.0), diffuseColor.rgb / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.02), (1.0 - facing) * 0.35);`)
      .replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          // Each flake is a mirror: it lights up only in the instant it is lined up with the sun.
          {
            vec3 toLight = directionalLights[0].direction, halfway = normalize(toLight + geometryViewDir);
            float lit = 1.0;
            #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
              lit = sunShadowAt(vCascadeWorld, vCascadeNormal);
            #endif
            vec3 metal = mix(vec3(1.0), diffuseColor.rgb / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.05), 0.55);
            float spark = pow(max(dot(flakeNormal, halfway), 0.0), 90.0) * flake.w * step(0.0, dot(nonPerturbedNormal, toLight));
            reflectedLight.directSpecular += metal * directionalLights[0].color * spark * flakeFade * lit * 0.95;
            // The sky is a light too: a soft, always present glitter.
            float glint = pow(max(dot(reflect(-geometryViewDir, flakeNormal), normalize((viewMatrix * vec4(0.25, 1.0, 0.1, 0.0)).xyz)), 0.0), 10.0) * flake.w;
            reflectedLight.indirectSpecular += metal * glint * flakeFade * 0.26;
          }
        #endif`);
  });
}
