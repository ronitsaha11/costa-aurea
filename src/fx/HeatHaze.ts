import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type PerspectiveCamera, RGBAFormat, Scene, ShaderMaterial, type Texture, Vector2, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';

const BLOBS = 6, PLUMES = 16;

/**
 * Hot air behind exhausts. Plumes are drawn into a small buffer that stores how far the light is bent,
 * not a colour; the final pass looks the scene up at the bent position, so whatever is behind wobbles.
 */
export class HeatHaze {
  readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false });
  active = false;
  private readonly scene = new Scene();
  private readonly geometry = new InstancedBufferGeometry();
  private readonly at = new InstancedBufferAttribute(new Float32Array(BLOBS * PLUMES * 4), 4).setUsage(DynamicDrawUsage);
  private readonly look = new InstancedBufferAttribute(new Float32Array(BLOBS * PLUMES * 2), 2).setUsage(DynamicDrawUsage);
  private readonly material: ShaderMaterial;
  private n = 0;
  private time = 0;

  constructor(noise: Texture) {
    const g = this.geometry;
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aAt', this.at); g.setAttribute('aLook', this.look);
    this.material = new ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uNoise: { value: noise }, uDepth: { value: null }, uRes: { value: new Vector2() }, uRange: { value: new Vector2() } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec2 aLook; varying vec2 vQ; varying vec3 vLook; varying vec4 vWave;
        void main() {
          vQ = position.xy;
          vec4 p = viewMatrix * vec4(aAt.xyz, 1.0);
          vLook = vec3(aLook.x, aLook.y, -p.z);
          p.xy += position.xy * aAt.w;
          gl_Position = projectionMatrix * p;
          // Closer than arm's length the lens would swim.
          vLook.x *= smoothstep(0.4, 1.6, vLook.z);
          vWave = vec4(position.xy * aAt.w, 0.0, 0.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec3 vLook; varying vec4 vWave; uniform float uTime; uniform sampler2D uNoise, uDepth; uniform vec2 uRes, uRange;
        void main() {
          float r = dot(vQ, vQ);
          if (r > 1.0) discard;
          float z = texture2D(uDepth, gl_FragCoord.xy / uRes).r * 2.0 - 1.0;
          float solid = 2.0 * uRange.x * uRange.y / (uRange.y + uRange.x - z * (uRange.y - uRange.x));
          if (solid < vLook.z - 0.25) discard;
          // Two layers of rising noise that slide through each other: small cells near the pipe, rolling ones behind.
          vec2 p = vWave.xy;
          vec2 a = texture2D(uNoise, p * 0.42 + vec2(vLook.y * 3.1, vLook.y * 1.7 - uTime * 0.55)).gb + texture2D(uNoise, p * 0.8 + vec2(uTime * 0.21, vLook.y - uTime * 0.9)).bg - 1.0;
          gl_FragColor = vec4(a * vLook.x * (1.0 - r) * (1.0 - r) / max(vLook.z, 1.0), 0.0, 1.0); // additive blending multiplies by alpha
        }`,
    });
    const mesh = new Mesh(g, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  /** One exhaust, this frame. `back` points where the gas goes; `length` is in metres. */
  plume(at: Vector3, back: Vector3, strength: number, length: number) {
    if (strength < 0.003 || this.n >= BLOBS * PLUMES) return;
    for (let i = 0; i < BLOBS; i++) {
      const t = (i + 0.4) / BLOBS, d = length * t;
      this.at.setXYZW(this.n, at.x + back.x * d, at.y + back.y * d + t * t * 0.7, at.z + back.z * d, 0.18 + 0.8 * t);
      this.look.setXY(this.n, strength * (1.15 - t), i * 0.37 + at.x * 0.01);
      this.n++;
    }
  }

  render(gl: WebGLRenderer, camera: PerspectiveCamera, depth: Texture, dt: number) {
    this.active = this.n > 0;
    this.time += dt;
    if (!this.active) return;
    const { uniforms } = this.material;
    this.geometry.instanceCount = this.n;
    this.at.needsUpdate = this.look.needsUpdate = true;
    this.n = 0;
    uniforms.uTime.value = this.time; uniforms.uDepth.value = depth;
    uniforms.uRes.value.set(this.target.width, this.target.height); uniforms.uRange.value.set(camera.near, camera.far);
    gl.setRenderTarget(this.target);
    gl.setClearColor(0, 0); gl.clear();
    gl.render(this.scene, camera);
  }
}
