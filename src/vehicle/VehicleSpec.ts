/**
 * The single performance definition. Every car in the game is simulated with this object;
 * the car catalogue has no way to override it, which is what guarantees identical performance.
 * Units: metres, seconds, kilograms, radians. "Accel" values are m/s².
 */
export const VEHICLE_SPEC = {
  mass: 1400,
  inertia: { pitch: 2500, yaw: 2800, roll: 950 },
  /** Chassis collider half extents and its centre height above the centre of mass. */
  halfExtents: { x: 0.98, y: 0.34, z: 2.26 },
  colliderLift: 0.16,

  wheelRadius: 0.35,
  wheelBase: 2.72,
  trackWidth: 1.66,
  /** Centre of mass height above the ground at rest. */
  rideHeight: 0.43,
  suspension: { frequency: 2.5, damping: 0.55, travel: 0.16 },
  gravity: 15,
  downforce: 0.0035,

  engineAccel: 13,
  enginePower: 640,
  drag: 0.00094,
  rolling: 0.25,
  coastDecel: 2.2,
  brakeDecel: 24,
  handbrakeDecel: 7,
  reverseAccel: 8,
  reverseSpeed: 13,

  /** Peak cornering acceleration, and how fast sideways velocity is removed (1/s). */
  gripAccel: 30,
  /** Extra cornering acceleration per (m/s)², like real downforce, so the car still turns at top speed. */
  gripAero: 0.003,
  gripRate: 14,
  minTurnRadius: 8.5,
  yawResponse: 15,
  steerAttack: 10,
  steerRelease: 11,

  /** Help for on/off keys. It is part of the car, so every driver, human or AI, gets the same. */
  assist: {
    /** Share of the road's own bend that the car follows without being asked. */
    follow: 0.55,
    /** How quickly the nose lines up with the road once the steering is released (1/s). */
    straighten: 4.5,
    /** Share of `straighten` that stays while a key is held, so a late release does not become a swerve. */
    held: 0.5,
    /** How strongly a drift's path bends back towards the road's direction (1/s). */
    driftGuide: 3,
    /** Beyond this angle to the road the driver clearly means it, and the help fades out (radians). */
    maxAngle: 0.7,
    /** Sideways push off a barrier while steering away from it, m/s². */
    wallRelease: 16,
  },

  drift: {
    minSpeed: 13,
    angle: 0.5,
    angleRange: 0.3,
    /** Path curvature acceleration: centre value and how much steering adds or removes. */
    turnAccel: 14.5,
    turnRange: 13.5,
    yawGain: 4.2,
    maxYawRate: 2.6,
    /** Seconds without steering into the slide before the car straightens itself. */
    release: 0.28,
  },

  nitro: { accel: 13, topSpeed: 108, drain: 0.3, regen: 0.02, driftGain: 0.2 },

  verge: { drag: 6, grip: 0.75 },
} as const;

/** Cornering acceleration available at a given speed on clean road, m/s². */
export const gripAt = (speed: number) => VEHICLE_SPEC.gripAccel + VEHICLE_SPEC.gripAero * speed * speed;

export type VehicleSpec = typeof VEHICLE_SPEC;
