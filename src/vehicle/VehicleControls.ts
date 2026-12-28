/** What a driver (keyboard, touch, gamepad, AI, network) asks of a car each physics step. */
export interface VehicleControls {
  /** -1 left .. 1 right */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  nitro: boolean;
}
export const neutralControls = (): VehicleControls => ({ steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false });
