import { BackSide, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DirectionalLight, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, ShaderMaterial, type WebGLRenderer } from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { ChaseCamera } from '../camera/ChaseCamera';
import { clamp, damp } from '../core/math';
import type { Quality } from '../fx/quality';
import type { CarView } from '../vehicle/CarView';

const ANGLE = 0.72, LIFT = 0.13;
const WALL = 13;

/** The garage: a dark studio with a polished floor, separate from the track so it costs nothing while driving. */
export class Showroom {
  readonly scene = new Scene();
  private angle = ANGLE;
  private lift = LIFT;
  private wantedAngle = ANGLE;
  private wantedLift = LIFT;
  private idle = 0;

  constructor(gl: WebGLRenderer, quality: Quality) {
    const { scene } = this;
    scene.background = new Color(0.006, 0.008, 0.011);
    this.light(gl);

    const wall = new Mesh(new CylinderGeometry(WALL, WALL, 7, 72, 1, true).translate(0, 3.5, 0), new ShaderMaterial({
      side: BackSide,
      vertexShader: 'varying vec2 vUv; varying float vY; void main(){ vUv = uv; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying float vY;
        void main() {
          // Tall panels washed by hidden lights along the floor.
          float x = fract(vUv.x * 30.0), panel = floor(vUv.x * 30.0);
          float seam = smoothstep(0.0, 0.012, x) * smoothstep(1.0, 0.988, x);
          float tone = 0.8 + 0.2 * fract(sin(panel * 91.7) * 437.5);
          float wash = exp(-vY * 0.75);
          vec3 c = mix(vec3(0.008, 0.011, 0.016), vec3(0.17, 0.125, 0.10), wash) * tone * mix(0.25, 1.0, seam);
          c += vec3(1.5, 0.72, 0.42) * smoothstep(0.045, 0.02, vY);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    scene.add(wall);

    const size = quality.name === 'low' ? 512 : 1024;
    const floor = new Reflector(new CircleGeometry(WALL, 64), {
      textureWidth: size, textureHeight: size, multisample: quality.msaa,
      shader: {
        name: 'ShowroomFloor',
        uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
        vertexShader: 'uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld; void main(){ vUv = textureMatrix * vec4(position, 1.0); vWorld = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse; varying vec4 vUv; varying vec3 vWorld;
          void main() {
            // Polished concrete: soften the mirror image and let it show most at grazing angles.
            vec2 uv = vUv.xy / vUv.w;
            vec3 mirror = vec3(0.0);
            for (int i = 0; i < 20; i++) {
              float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 20.0) * 0.009;
              mirror += min(texture2D(tDiffuse, uv + vec2(cos(a), sin(a) * 1.6) * r).rgb, vec3(1.1));
            }
            mirror /= 20.0;
            vec3 eye = normalize(cameraPosition - vWorld);
            float fresnel = 0.16 + 0.55 * pow(1.0 - max(eye.y, 0.0), 4.0);
            float pool = exp(-dot(vWorld.xz, vWorld.xz) * 0.045);
            vec3 c = mix(vec3(0.010, 0.012, 0.015), vec3(0.075, 0.078, 0.085), pool) + mirror * fresnel;
            gl_FragColor = vec4(c, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      },
    });
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
  }

  /** Softboxes that exist only as reflections, plus one real light for shape. */
  private light(gl: WebGLRenderer) {
    const studio = new Scene();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: [number, number, number]) => {
      const m = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color: new Color(...color) }));
      m.position.set(x, y, z);
      studio.add(m);
    };
    const room = new Mesh(new BoxGeometry(24, 10, 24).translate(0, 4.4, 0), new MeshBasicMaterial({ color: new Color(0.035, 0.04, 0.05), side: BackSide }));
    studio.add(room);
    box(24, 0.1, 24, 0, -0.6, 0, [0.03, 0.03, 0.034]);
    for (const x of [-2.7, 0, 2.7]) box(0.9, 0.1, 9, x, 5.2, 0, [13, 12.4, 11.6]);
    box(0.1, 2.2, 10, 10, 2.6, 1, [5.5, 3.6, 2.3]);
    box(0.1, 2.2, 10, -10, 2.6, 1, [2.0, 2.9, 4.4]);
    box(8, 1.4, 0.1, 0, 3.4, 11, [4.2, 4.3, 4.6]);
    box(8, 1.0, 0.1, 0, 3.0, -11, [3.4, 2.5, 1.9]);
    const pmrem = new PMREMGenerator(gl);
    this.scene.environment = pmrem.fromScene(studio, 0.01, 0.1, 60).texture;
    this.scene.environmentIntensity = 0.9;
    pmrem.dispose();
    studio.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); (o.material as MeshBasicMaterial).dispose(); } });

    const key = new DirectionalLight(new Color(1, 0.93, 0.85), 0.7);
    key.position.set(4, 7, 5);
    this.scene.add(key);
  }

  /** Puts a car on the floor and swings the camera round to it. */
  show(view: CarView, swing = 0.9) {
    this.scene.add(view.root);
    view.park();
    this.wantedAngle = ANGLE;
    this.wantedLift = LIFT;
    this.angle = ANGLE + swing;
    this.idle = 0;
  }

  /** Drag distance in shares of the screen width and height. */
  turn(dx: number, dy: number) {
    this.wantedAngle -= dx * 5;
    this.wantedLift = clamp(this.wantedLift + dy * 1.4, 0.02, 0.75);
    this.idle = 0;
  }

  update(camera: ChaseCamera, aspect: number, dt: number) {
    this.idle += dt;
    if (this.idle > 5) this.wantedAngle += dt * 0.16;
    this.angle = damp(this.angle, this.wantedAngle, 7, dt);
    this.lift = damp(this.lift, this.wantedLift, 7, dt);
    camera.inspect(this.angle, this.lift, aspect);
  }
}
