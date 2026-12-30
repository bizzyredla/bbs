// Golf ball flight and club data. Pure functions, no DOM.
const R = 0.021335, AREA = Math.PI * R * R, MASS = 0.04593, G = 9.81;
export const MPS_TO_MPH = 2.236936;
const M_TO_YD = 1.093613;

// Drag/lift coefficients fitted to published tour-average launch and carry
// numbers (12 clubs, 0.8% rms). See test/unit.test.mjs.
const CD0 = 0.13637, CD_SPIN = 0.25638, CL_MAX = 0.14871, CL_RATE = 10.572;

// spin: tour-average rpm at refMph ball speed. The camera cannot see spin, so
// carry relies on these. GW/SW/LW rows are extrapolated, not published.
// smash: typical amateur ball speed / club speed.
export const CLUBS = [
  ['Driver', 2686, 167, 1.45], ['3 wood', 3655, 158, 1.45], ['5 wood', 4350, 152, 1.43],
  ['Hybrid', 4437, 146, 1.42], ['4 iron', 4836, 137, 1.39], ['5 iron', 5361, 132, 1.37],
  ['6 iron', 6231, 127, 1.35], ['7 iron', 7097, 120, 1.32], ['8 iron', 7998, 115, 1.30],
  ['9 iron', 8647, 109, 1.26], ['PW', 9304, 102, 1.20], ['GW', 9600, 96, 1.15],
  ['SW', 9900, 90, 1.10], ['LW', 10000, 82, 1.05],
].map(([name, spin, refMph, smash]) => ({ name, spin, refMph, smash }));
export const clubByName = n => CLUBS.find(c => c.name === n) || CLUBS[7];

// Slower swings spin a little less; exponent matches the LPGA averages.
export const estimateSpin = (club, mph) => club.spin * Math.pow(Math.max(mph, 5) / club.refMph, 0.3);

export const airDensity = (altitudeFt = 0) => 1.225 * Math.pow(1 - 2.25577e-5 * altitudeFt * 0.3048, 4.2559);

export function flight(mph, launchDeg, spinRpm, altitudeFt = 0) {
  const v = mph / MPS_TO_MPH, a = launchDeg * Math.PI / 180, dt = 0.005, rho = airDensity(altitudeFt);
  let vx = v * Math.cos(a), vy = v * Math.sin(a), w = spinRpm * 2 * Math.PI / 60;
  let x = 0, y = 0, apex = 0, t = 0;
  for (; t < 15; t += dt) {
    const s = Math.hypot(vx, vy);
    if (s < 0.01) break;
    const S = w * R / s, cd = CD0 + CD_SPIN * S, cl = CL_MAX * (1 - Math.exp(-CL_RATE * S));
    const k = 0.5 * rho * AREA / MASS * s;
    const ax = -k * (cd * vx + cl * vy), ay = k * (cl * vx - cd * vy) - G;
    vx += ax * dt; vy += ay * dt; x += vx * dt; y += vy * dt;
    w *= Math.exp(-dt / 25);
    if (y > apex) apex = y;
    if (y < 0) break;
  }
  return { carryYd: x * M_TO_YD, apexFt: apex * 3.28084, timeS: t };
}

// errFrac: 1-sigma-ish relative uncertainty on ball speed.
export function shot(clubName, mph, launchDeg, altitudeFt = 0, errFrac = 0.05) {
  const club = clubByName(clubName), at = m => flight(m, launchDeg, estimateSpin(club, m), altitudeFt);
  const f = at(mph);
  return {
    ballMph: mph, launchDeg, spinRpm: estimateSpin(club, mph), clubMph: mph / club.smash, ...f,
    carryErrYd: (at(mph * (1 + errFrac)).carryYd - at(mph * (1 - errFrac)).carryYd) / 2,
  };
}
