import { WIND_DIR } from './desertNoise';

export interface DesertWindState {
  dirX: number;
  dirZ: number;
  speed: number;
  gust: number;
  offsetX: number;
  offsetZ: number;
  update: (elapsed: number, dt: number) => void;
}

const _baseLen = Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _baseAngle = Math.atan2(WIND_DIR.z / _baseLen, WIND_DIR.x / _baseLen);

/**
 * Cohesive, organic dusk wind model shared across cape physics, footprint sand drift,
 * footstep dust/grains, ambient spindrift streaks, and procedural wind audio.
 *
 * Meanders gently around the prevailing dune-forming wind direction (+/-14 deg)
 * with calm lulls, steady breezes, and occasional soft sweeping gusts.
 */
export function createDesertWind(): DesertWindState {
  let dirX = Math.cos(_baseAngle);
  let dirZ = Math.sin(_baseAngle);
  let speed = 1.85;
  let gust = 0.58;
  let offsetX = 0;
  let offsetZ = 0;

  function update(elapsed: number, dt: number): void {
    // Organic wind vane meander around dune wind axis (never snaps or fights ripple grain)
    const angleDrift =
      Math.sin(elapsed * 0.22 + 0.4) * 0.18 +
      Math.sin(elapsed * 0.46 - 1.1) * 0.095 +
      Math.sin(elapsed * 0.85 + 2.3) * 0.04;
    const angle = _baseAngle + angleDrift;
    dirX = Math.cos(angle);
    dirZ = Math.sin(angle);

    // Brisk dusk wind with rolling gusts (~8-12s waves, lulls ~0.95, strong sweeps ~2.9)
    const swell = Math.sin(elapsed * 0.56 + 0.6) * 0.5 + 0.5;
    const pulse = Math.sin(elapsed * 1.15 + 1.4) * 0.5 + 0.5;
    const shimmer = Math.sin(elapsed * 2.15 - 0.9) * 0.5 + 0.5;

    const gustWave = Math.pow(swell, 1.35) * 0.95 + Math.pow(pulse, 1.8) * 0.55;
    const targetSpeed = 0.95 + gustWave * 1.25 + shimmer * 0.25;
    const blend = 1 - Math.exp(-Math.max(0, dt) * 2.8);
    speed += (targetSpeed - speed) * blend;

    const rawGust = (speed - 0.95) / 1.65;
    gust = rawGust < 0 ? 0 : rawGust > 1 ? 1 : rawGust;

    // Integrate accumulated drift offset so airborne particles and grains accelerate seamlessly
    offsetX += dirX * speed * dt;
    offsetZ += dirZ * speed * dt;
  }

  const state: DesertWindState = {
    get dirX() {
      return dirX;
    },
    get dirZ() {
      return dirZ;
    },
    get speed() {
      return speed;
    },
    get gust() {
      return gust;
    },
    get offsetX() {
      return offsetX;
    },
    get offsetZ() {
      return offsetZ;
    },
    update,
  };

  return state;
}
