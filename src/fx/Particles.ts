import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, ShaderMaterial, type Texture, Vector3 } from 'three';

export interface ParticleOptions {
  life: number; size: number; grow: number; color: [number, number, number]; alpha: number; drag?: number; gravity?: number;
  /** Seconds of motion each quad is stretched along; 0 keeps it a round puff. */
  streak?: number;
}

/** Fixed-size pool of camera-facing quads in one draw call. */
export class Particles {
  readonly mesh: Mesh;
  private next = 0;
  private readonly p: Float32Array; // position, age fraction
  private readonly v: Float32Array;
  private readonly look: Float32Array; // size, alpha, stretch, seed
  private readonly tint: Float32Array;
  private readonly state: { life: number; age: number; o: ParticleOptions }[];
  private readonly attrs: InstancedBufferAttribute[];

  constructor(private readonly count: number, noise: Texture, additive: boolean) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = count;
    this.p = new Float32Array(count * 4); this.v = new Float32Array(count * 3);
    this.look = new Float32Array(count * 4); this.tint = new Float32Array(count * 3);
    this.state = Array.from({ length: count }, () => ({ life: 0, age: 1, o: {} as ParticleOptions }));
    this.attrs = ([['aP', this.p, 4], ['aV', this.v, 3], ['aL', this.look, 4], ['aC', this.tint, 3]] as const).map(([name, arr, size]) => {
      const a = new InstancedBufferAttribute(arr, size);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    const material = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: { uNoise: { value: noise } },
      vertexShader: /* glsl */ `
        attribute vec4 aP; attribute vec3 aV; attribute vec4 aL; attribute vec3 aC;
        varying vec2 vQ; varying vec4 vC; varying float vSeed;
        void main() {
          vQ = position.xy; vC = vec4(aC, aL.y); vSeed = aL.w;
          vec4 m = viewMatrix * vec4(aP.xyz, 1.0);
          vec2 axis = (viewMatrix * vec4(aV, 0.0)).xy * aL.z;
          float a = aL.w * 6.28318 + aP.w * 0.8;
          mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
          float len = length(axis);
          vec2 dir = len > 1e-4 ? axis / len : vec2(1.0, 0.0);
          m.xy += aL.z > 0.0 ? dir * position.x * (aL.x + len) + vec2(-dir.y, dir.x) * position.y * aL.x : r * position.xy * aL.x;
          gl_Position = aL.y > 0.002 ? projectionMatrix * m : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec4 vC; varying float vSeed; uniform sampler2D uNoise;
        void main() {
          float r = length(vQ);
          float puff = texture2D(uNoise, vQ * 0.16 + vSeed * 7.0).g;
          float a = ${additive ? 'pow(max(1.0 - r, 0.0), 1.5)' : 'smoothstep(1.0, 0.3, r) * (0.55 + 0.6 * puff)'};
          gl_FragColor = vec4(vC.rgb, vC.a * a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 4 : 3;
  }

  emit(at: Vector3, vx: number, vy: number, vz: number, o: ParticleOptions) {
    const i = this.next;
    this.next = (this.next + 1) % this.count;
    this.p.set([at.x, at.y, at.z, 0], i * 4);
    this.v.set([vx, vy, vz], i * 3);
    this.tint.set(o.color, i * 3);
    this.look.set([o.size, o.alpha, o.streak ?? 0, Math.random()], i * 4);
    this.state[i] = { life: o.life, age: 0, o };
  }

  update(dt: number) {
    for (let i = 0; i < this.count; i++) {
      const s = this.state[i];
      if (s.age >= 1) { this.look[i * 4 + 1] = 0; continue; }
      s.age += dt / s.life;
      const { o } = s, keep = Math.exp(-(o.drag ?? 0) * dt), v = i * 3, p = i * 4;
      this.v[v] *= keep; this.v[v + 1] = this.v[v + 1] * keep - (o.gravity ?? 0) * dt; this.v[v + 2] *= keep;
      this.p[p] += this.v[v] * dt; this.p[p + 1] += this.v[v + 1] * dt; this.p[p + 2] += this.v[v + 2] * dt; this.p[p + 3] = s.age;
      this.look[p] += o.grow * dt * (1 - s.age * 0.6);
      this.look[p + 1] = o.alpha * Math.min(1, s.age * 12) * (1 - s.age) ** 1.4;
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }
}
