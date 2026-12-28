import { type Color, DirectionalLight, Matrix4, type Scene, ShaderChunk, type Texture, Vector3 } from 'three';
import { SHADE_FAR, SHADE_NEAR } from '../world/scatter';

export interface CascadeSpec {
  /** Half the width of the square covered, metres. */
  extent: number;
  /** How far ahead of the car the square is centred. */
  ahead: number;
  map: number;
  /** Blur in shadow texels: higher is softer. */
  radius: number;
  /** Redraw every n-th frame. Far shadows barely change. */
  every: number;
}

let patched = false;
/**
 * Replaces Three's one-map-per-light lookup. With more than one shadow-casting directional light, the
 * first is the sun and all of them are its cascades: each pixel uses the finest map that covers it and
 * blends into the next near its border.
 */
function patchShaders() {
  if (patched) return;
  patched = true;
  const swap = (chunk: 'shadowmap_pars_vertex' | 'shadowmap_vertex' | 'shadowmap_pars_fragment' | 'lights_fragment_begin', from: string, to: string) => {
    // Blank lines differ between Three's source and its published build.
    ShaderChunk[chunk] = ShaderChunk[chunk].replace(/\n\s*\n/g, '\n').replace(/\n[ \t]+/g, '\n');
    if (!ShaderChunk[chunk].includes(from)) throw new Error(`Three's ${chunk} has changed; update Cascades.ts`);
    ShaderChunk[chunk] = ShaderChunk[chunk].replace(from, () => to);
  };
  const varying = 'varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];';
  const cascade = `#if NUM_DIR_LIGHT_SHADOWS > 1\nvarying vec3 vCascadeWorld; varying vec3 vCascadeNormal;\n#else\n${varying}\n#endif\n`;
  swap('shadowmap_pars_vertex', varying, cascade);
  swap('shadowmap_vertex', '#if NUM_DIR_LIGHT_SHADOWS > 0\n#pragma', '#if NUM_DIR_LIGHT_SHADOWS > 1\nvCascadeWorld = worldPosition.xyz; vCascadeNormal = shadowWorldNormal;\n#elif NUM_DIR_LIGHT_SHADOWS > 0\n#pragma');
  swap('shadowmap_pars_fragment', varying, `${cascade}#if NUM_DIR_LIGHT_SHADOWS > 1\nuniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];\n#endif\n`);
  // Defined after getShadow, which it uses.
  swap('shadowmap_pars_fragment', '#if NUM_SUN_LIGHT_SHADOWS > 0\nfloat getSunShadow(', `#if NUM_DIR_LIGHT_SHADOWS > 1
    float sunShadowAt(vec3 world, vec3 normal) {
      float left = 1.0, lit = 0.0;
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
        if (left > 0.001) {
          DirectionalLightShadow d = directionalLightShadows[ i ];
          vec3 c = (directionalShadowMatrix[ i ] * vec4(world + normal * d.shadowNormalBias, 1.0)).xyz;
          vec2 e = 1.0 - smoothstep(vec2(0.44), vec2(0.495), abs(c.xy - 0.5));
          float w = left * e.x * e.y;
          if (w > 0.0) {
            lit += w * getShadow(directionalShadowMap[ i ], d.shadowMapSize, d.shadowIntensity, d.shadowBias, d.shadowRadius, vec4(c, 1.0));
            left -= w;
          }
        }
      }
      #pragma unroll_loop_end
      return lit + left;
    }
  #endif
  #if NUM_SUN_LIGHT_SHADOWS > 0\nfloat getSunShadow(`);
  swap('lights_fragment_begin', 'DirectionalLight directionalLight;', 'DirectionalLight directionalLight;');
  const start = ShaderChunk.lights_fragment_begin.indexOf('#pragma unroll_loop_start', ShaderChunk.lights_fragment_begin.indexOf('DirectionalLight directionalLight;'));
  const end = ShaderChunk.lights_fragment_begin.indexOf('#pragma unroll_loop_end', start) + '#pragma unroll_loop_end'.length;
  const loop = ShaderChunk.lights_fragment_begin.slice(start, end);
  swap('lights_fragment_begin', loop, `
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
      directionalLight = directionalLights[ 0 ];
      getDirectionalLightInfo( directionalLight, directLight );
      if ( receiveShadow ) directLight.color *= sunShadowAt( vCascadeWorld, vCascadeNormal );
      #ifdef SURFACE_SHADOW
        directLight.color *= surfaceShadow;
      #endif
      RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    #else
      ${loop}
    #endif`);
}

/** Cascaded shadow maps for the sun: razor sharp around the car, softer and coarser with distance. */
export class Cascades {
  readonly lights: DirectionalLight[] = [];
  private frame = 0;
  private readonly right: Vector3;
  private readonly up: Vector3;

  constructor(scene: Scene, private readonly toSun: Vector3, color: Color, intensity: number, private readonly specs: CascadeSpec[]) {
    if (specs.length < 2) throw new Error('Cascades need at least two shadow maps');
    patchShaders();
    this.right = new Vector3(0, 1, 0).cross(toSun).normalize();
    this.up = toSun.clone().cross(this.right);
    specs.forEach(({ extent, map, radius }, i) => {
      // Only the first one shines; the others exist for their shadow maps.
      const light = new DirectionalLight(color, i ? 0 : intensity), { shadow } = light, cam = shadow.camera;
      light.castShadow = true;
      light.name = `cascade${i}`;
      shadow.mapSize.set(map, map);
      cam.left = cam.bottom = -extent; cam.right = cam.top = extent;
      cam.near = 1; cam.far = this.reach(extent) * 2;
      cam.updateProjectionMatrix();
      // A low sun grazes the road, so offsets must grow with texel size or coarse maps show acne.
      const texel = (2 * extent) / map;
      shadow.bias = (-0.0065 * texel * 420) / cam.far;
      shadow.normalBias = 1.3 * texel;
      shadow.radius = radius;
      shadow.autoUpdate = false;
      cam.layers.enable(i < 2 ? SHADE_NEAR : SHADE_FAR);
      this.lights.push(light);
      scene.add(light, light.target);
    });
  }

  private reach(extent: number) { return 150 + extent * 1.6; }

  /** Call once per drawn frame. Squares move in whole texels, so edges never crawl. */
  update(focus: Vector3, forward: Vector3) {
    this.lights.forEach((light, i) => {
      const { extent, ahead, map, every } = this.specs[i];
      const at = light.target.position, moved = at.distanceToSquared(focus) > (extent + ahead) ** 2;
      if (this.frame > 1 && !moved && (this.frame + i) % every) return;
      const texel = (2 * extent) / map;
      at.copy(focus).addScaledVector(forward, ahead);
      const a = Math.round(at.dot(this.right) / texel) * texel, b = Math.round(at.dot(this.up) / texel) * texel, d = Math.round(at.dot(this.toSun));
      at.set(0, 0, 0).addScaledVector(this.right, a).addScaledVector(this.up, b).addScaledVector(this.toSun, d);
      light.position.copy(at).addScaledVector(this.toSun, this.reach(extent));
      light.updateMatrixWorld(); light.target.updateMatrixWorld();
      light.shadow.needsUpdate = true;
    });
    this.frame++;
  }

  /** For passes that look up sunlight themselves: the two widest maps, finest first. */
  wide(): { map: Texture | null; matrix: Matrix4 }[] {
    return this.lights.slice(-2).map(({ shadow }) => ({ map: shadow.map?.depthTexture ?? null, matrix: shadow.matrix }));
  }
}
