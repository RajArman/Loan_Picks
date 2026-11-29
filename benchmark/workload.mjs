// Deterministic, realistic filter session on the All Products page.
// Every variant replays exactly the same steps with exactly the same delays.

// mulberry32: small seeded PRNG so the sequence is reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Typing profiles: inter-key gap range (ms) and the chance of a hesitation
// pause (thinking mid-word) and its range.
export const PROFILES = {
  average: { gap: [90, 200], hesitation: 0.12, pause: [350, 650], seed: 42 },
  fast: { gap: [60, 140], hesitation: 0.05, pause: [350, 650], seed: 7 },
};

const between = (r, [lo, hi]) => Math.round(lo + r() * (hi - lo));

// Steps: { field, action: 'type'|'key', value, delayAfter }.
export function buildWorkload(profileName) {
  const p = PROFILES[profileName];
  const r = rng(p.seed);
  const gap = () => (r() < p.hesitation ? between(r, p.pause) : between(r, p.gap));
  const steps = [];
  const type = (field, text) => {
    for (const ch of text) steps.push({ field, action: 'type', value: ch, delayAfter: gap() });
  };
  const keys = (field, key, n, range) => {
    for (let i = 0; i < n; i++) steps.push({ field, action: 'key', value: key, delayAfter: between(r, range) });
  };
  const moveToNextField = () => {
    steps[steps.length - 1].delayAfter = between(r, [700, 1300]);
  };

  type('provider', 'aurora'); moveToNextField();
  type('score', '720'); moveToNextField();
  type('income', '45000'); moveToNextField();
  keys('apr', 'ArrowLeft', 16, [40, 90]); moveToNextField(); // slider 20% → 12% in 0.5 steps
  keys('provider', 'Backspace', 6, [50, 110]); // correct the provider
  type('provider', 'granite');

  return {
    profile: profileName,
    settings: p,
    steps,
    inputEvents: steps.length,
    final: { search: 'granite', minScore: '720', minIncome: '45000', maxApr: '12' },
  };
}
