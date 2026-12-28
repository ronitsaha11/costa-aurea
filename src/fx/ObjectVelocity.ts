import { DoubleSide, HalfFloatType, Matrix4, type Object3D, type PerspectiveCamera, RGBAFormat, Scene, ShaderMaterial, type Texture, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';

/** Layer of everything that moves on its own: the bodies and wheels of all cars. */
export const MOVING = 2;

/**
 * How far every point of every car moved on screen since the last frame, wheels included. The road and
 * scenery are not drawn here: their motion follows from depth and the camera alone. The player's car
 * keeps pace with the camera, so its own motion is close to nothing, and that is why it stays sharp.
 *
 * RG: movement in screen shares. B: 1 where a car is.
 */
export class ObjectVelocity {
  readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat });
  private readonly scene = new Scene();
  private readonly before = new WeakMap<Object3D, Matrix4>();
  private readonly drawn: Object3D[] = [];

  constructor() {
    const material = new ShaderMaterial({
      side: DoubleSide,
      uniforms: { uBefore: { value: new Matrix4() }, uCameraBefore: { value: new Matrix4() }, uDepth: { value: null }, uRes: { value: new Vector2() }, uRange: { value: new Vector2() } },
      vertexShader: /* glsl */ `
        uniform mat4 uBefore, uCameraBefore; varying vec4 vNow, vThen; varying float vAway;
        #ifdef USE_INSTANCING
          attribute mat4 aBefore;
        #endif
        void main() {
          vec4 now = vec4(position, 1.0), then = now;
          #ifdef USE_INSTANCING
            now = instanceMatrix * now; then = aBefore * then;
          #endif
          vec4 eye = modelViewMatrix * now;
          vAway = -eye.z; vNow = projectionMatrix * eye; vThen = uCameraBefore * uBefore * then;
          gl_Position = vNow;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vNow, vThen; varying float vAway; uniform sampler2D uDepth; uniform vec2 uRes, uRange;
        void main() {
          // Hidden behind something that is not a car.
          float z = texture2D(uDepth, gl_FragCoord.xy / uRes).r * 2.0 - 1.0;
          if (2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x)) < vAway * 0.99 - 0.12) discard;
          gl_FragColor = vec4((vNow.xy / vNow.w - vThen.xy / vThen.w) * 0.5, 1.0, 1.0);
        }`,
    });
    this.scene.overrideMaterial = material;
    this.scene.matrixWorldAutoUpdate = false;
    material.onBeforeRender = (_gl, _scene, _camera, _geometry, object) => {
      const o = object as unknown as Object3D;
      material.uniforms.uBefore.value = this.before.get(o) ?? o.matrixWorld;
      material.uniformsNeedUpdate = true;
      this.drawn.push(o);
    };
  }

  /** What to look for cars in. They keep their place in the real scene. */
  track(roots: Object3D[]) { this.scene.children = roots; }

  render(gl: WebGLRenderer, camera: PerspectiveCamera, depth: Texture, cameraBefore: Matrix4) {
    const { uniforms } = this.scene.overrideMaterial as ShaderMaterial, mask = camera.layers.mask, shadows = gl.shadowMap.autoUpdate;
    uniforms.uCameraBefore.value = cameraBefore; uniforms.uDepth.value = depth;
    uniforms.uRes.value.set(this.target.width, this.target.height); uniforms.uRange.value.set(camera.near, camera.far);
    camera.layers.set(MOVING);
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(this.target);
    gl.setClearColor(0, 0); gl.clear();
    gl.render(this.scene, camera);
    camera.layers.mask = mask;
    gl.shadowMap.autoUpdate = shadows;
    for (const o of this.drawn) (this.before.get(o) ?? this.before.set(o, new Matrix4()).get(o)!).copy(o.matrixWorld);
    this.drawn.length = 0;
  }
}
