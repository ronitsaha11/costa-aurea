import { type Color, CubeCamera, HalfFloatType, LinearMipmapLinearFilter, type Material, type Object3D, type PerspectiveCamera, type Scene, ShaderChunk, type Texture, Vector3, WebGLCoordinateSystem, WebGLCubeRenderTarget, type WebGLRenderer } from 'three';
import { extend } from './shaders';

/** Sides in the order they are refreshed, one a frame: +x, -z, -x, +z, up. The road below is captured once in a while. */
const ORDER = [0, 5, 1, 4, 2, 0, 5, 1, 4, 3];
/**
 * `depth`: how far away the things typically are that a surface reflects, metres. Beside a car that is the
 * roadside; a flat road seen at a low angle mirrors what stands much farther off.
 * `reach`: farther from the player than this the picture no longer fits and only the sky is reflected.
 */
const CAR = { depth: 16, reach: 45 };
export const ROAD = { depth: 55, reach: 130 };

/**
 * What cars and puddles reflect besides the sky: buildings, palms, the tunnel and its lamps, other cars.
 * Drawing all six sides every frame would cost too much, so one is drawn per frame, and the shader
 * corrects each one for how far a surface is from where it was taken: panels, puddles and other cars all see
 * the right part of the street, even in a picture a few frames old. Where nothing stands, the sky shows through.
 */
export class Surroundings {
  private readonly target: WebGLCubeRenderTarget;
  private readonly eye: CubeCamera;
  private readonly options = { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter } as const;
  private readonly uniforms = {
    uAround: { value: null as Texture | null }, uAroundOn: { value: 0 },
    /** Where each side was drawn from. */
    uFrom: { value: Array.from({ length: 6 }, () => new Vector3()) },
  };
  private next = 0;
  private fresh = false;
  private frame = 0;

  constructor(private readonly gl: WebGLRenderer, size: number, private readonly every: number, far: number) {
    this.target = new WebGLCubeRenderTarget(size, this.options);
    this.uniforms.uAround.value = this.target.texture;
    this.eye = new CubeCamera(0.4, far, this.target);
    this.eye.coordinateSystem = WebGLCoordinateSystem;
    this.eye.updateCoordinateSystem();
  }

  /** Makes a material show the surroundings on top of the sky it already reflects. */
  readonly patch = <T extends Material>(material: T, { depth, reach } = CAR) => extend(material, `surroundings${depth}`, (shader) => {
    Object.assign(shader.uniforms, this.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        uniform samplerCube uAround; uniform float uAroundOn; uniform vec3 uFrom[6];
        vec3 withSurroundings(vec3 sky, vec3 dir, vec3 at, float roughness) {
          float near = uAroundOn * (1.0 - smoothstep(${(reach * 0.5).toFixed(1)}, ${reach.toFixed(1)}, distance(at, uFrom[0])));
          if (near < 0.01 || roughness > 0.7) return sky;
          vec3 a = abs(dir);
          int side = a.x >= a.y && a.x >= a.z ? (dir.x > 0.0 ? 0 : 1) : a.y >= a.z ? (dir.y > 0.0 ? 2 : 3) : (dir.z > 0.0 ? 4 : 5);
          vec4 seen = textureLod(uAround, dir * ${depth.toFixed(1)} + at - uFrom[side], roughness * 6.0) * near;
          return sky * (1.0 - seen.a) + seen.rgb;
        }`)
      .replace('#include <envmap_physical_pars_fragment>', ShaderChunk.envmap_physical_pars_fragment.replace(
        'return envMapColor.rgb * envMapIntensity;', 'return withSurroundings(envMapColor.rgb, reflectVec, cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz, roughness) * envMapIntensity;'));
  });

  /** Off in the garage, which has its own reflections. */
  hide() { this.uniforms.uAroundOn.value = 0; this.fresh = false; }

  /** Call once per frame, after it is drawn: shadows and moving things are then up to date. `car` is left out of its own reflection. */
  update(scene: Scene, car: Object3D) {
    const { gl, eye, uniforms } = this;
    // A jump (respawn, new race) leaves nothing worth sliding along.
    if (eye.position.distanceToSquared(car.position) > 400) this.fresh = false;
    if (this.fresh && this.frame++ % this.every) return;
    this.next = (this.next + 1) % ORDER.length;
    const faces = this.fresh ? [ORDER[this.next]] : [0, 1, 2, 3, 4, 5];
    eye.position.copy(car.position).y += 0.9;
    eye.updateMatrixWorld();

    const { background, matrixWorldAutoUpdate } = scene, alpha = gl.getClearAlpha(), shadows = gl.shadowMap.autoUpdate;
    // Other cars and puddles read this very picture, which is not possible while it is being drawn.
    uniforms.uAround.value = null; uniforms.uAroundOn.value = 0;
    scene.background = null;
    scene.matrixWorldAutoUpdate = false;
    car.visible = false;
    gl.shadowMap.autoUpdate = false;
    gl.setClearAlpha(0);
    for (const face of faces) {
      this.target.texture.generateMipmaps = face === faces[faces.length - 1];
      gl.setRenderTarget(this.target, face);
      gl.clear();
      gl.render(scene, eye.children[face] as PerspectiveCamera);
      uniforms.uFrom.value[face].copy(eye.position);
    }
    gl.setRenderTarget(null);
    gl.setClearAlpha(alpha);
    gl.shadowMap.autoUpdate = shadows;
    car.visible = true;
    scene.background = background as Color;
    scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;

    this.fresh = true;
    uniforms.uAround.value = this.target.texture; uniforms.uAroundOn.value = 1;
  }
}
