/* Calculation engine — client-side port of the original FastAPI backend (main.py). */
const ELEMENTS = ["N", "P", "K", "Mg", "S", "Fe", "Mn", "B", "Zn", "Mo", "Cu", "Ca"];
const CONCENTRATE_VOLUME_ML = 5000;

const STAGE_NAMES = { seedling: "Seedling / Cuttings", veg: "Vegetative", flower: "Flowering", flush: "Flush" };
const STAGE_PH_RANGES = { seedling: [5.5, 6.0], veg: [5.8, 6.2], flower: [6.0, 6.5], flush: [5.8, 6.2] };
const BUFFER_FACTORS = { soft: 1.0, medium: 2.0, hard: 3.5 };
const PH_DOWN_BASE = 1.0; // mL per 10 L per 1.0 pH (phosphoric acid ~50%)
const PH_UP_BASE = 1.5;   // mL per 10 L per 1.0 pH (potassium hydroxide ~45%)

const P = (id, name, short, kind, composition, dose_unit, sachet_g = null) =>
  ({ id, name, short, kind, composition, dose_unit, sachet_g });

const PRODUCTS = Object.fromEntries([
  P("hortimix_a", "Hortimix Part A", "Part A", "concentrate",
    { N: 66, P: 45, K: 239, Mg: 45, S: 71, Fe: 1.7, Mn: 0.4, B: 0.5, Zn: 0.2, Mo: 0.05, Cu: 0.03 }, "per_L", 525),
  P("hortimix_b", "Hortimix Part B", "Part B", "concentrate", { N: 155, Ca: 190 }, "per_L", 350),
  P("hortimix_c", "Hortimix Part C (MKP)", "Part C / MKP", "concentrate", { P: 227, K: 286 }, "per_L", 125),
  P("ehg_micro", "EHG Micro", "Micro", "liquid",
    { N: 50.3, K: 16.7, Fe: 0.957, Mn: 0.242, B: 0.242, Zn: 0.1177, Mo: 0.0065, Cu: 0.013, Ca: 52.7 }, "per_10L"),
  P("ehg_grow", "EHG Grow", "Grow", "liquid", { N: 22.5, P: 7.8, K: 40, S: 3.3, Mg: 6.9 }, "per_10L"),
  P("ehg_bloom", "EHG Bloom", "Bloom", "liquid", { N: 9.9, P: 25.3, K: 47.4, S: 12.2, Mg: 12.9 }, "per_10L"),
  P("gh_micro_soft", "GH Flora Micro — Soft Water", "Micro (soft)", "liquid",
    { N: 60.72, K: 15.78, Fe: 1.45, Mn: 0.6, B: 0.12, Zn: 0.18, Mo: 0.04, Cu: 0.12, Ca: 17 }, "per_L"),
  P("gh_micro_hard", "GH Flora Micro — Hard Water", "Micro (hard)", "liquid",
    { N: 45.4, K: 10.59, Fe: 1.52, Mn: 0.635, B: 0.01, Zn: 0.196, Cu: 0.112, Ca: 4.24 }, "per_L"),
  P("gh_grow", "GH Flora Grow", "Grow", "liquid", { N: 24.2, P: 5.75, K: 55.18, Mg: 5.01 }, "per_L"),
  P("gh_bloom", "GH Flora Bloom", "Bloom", "liquid", { P: 25.9, K: 32.6, S: 19.4, Mg: 18.8 }, "per_L"),
].map((p) => [p.id, p]));

// Doses use each product's native unit (hortimix: mL/L, ehg: mL/10 L, gh: mL/L).
// _ec = expected E.C., _note = annotation for that week.
const H = (a, b, c, ec, note) => ({ hortimix_a: a, hortimix_b: b, ...(c ? { hortimix_c: c } : {}), _ec: ec, ...(note ? { _note: note } : {}) });
const E = (m, g, b) => ({ ehg_micro: m, ehg_grow: g, ehg_bloom: b });
const G = (m, g, b) => ({ gh_micro: m, gh_grow: g, gh_bloom: b });

const SCHEDULES = {
  hortimix: {
    seedling: { 1: H(1, 1, 0, 0.2, "Established seedlings"), 2: H(2, 2, 0, 0.4, "Advanced seedlings / young clones") },
    veg: { 3: H(3, 3, 0, 0.6), 4: H(4, 4, 0, 0.7), 5: H(5, 5, 0, 0.8), 6: H(6, 6, 0, 1.0, "Full veg / pre-flower"), 7: H(7, 7, 0, 1.1) },
    flower: {
      8: H(6, 8, 2, 1.2, "Flower week 1 — MKP starts"), 9: H(7, 9, 2, 1.3, "Mid-flower"),
      10: H(7, 10, 3, 1.4), 11: H(8, 11, 3, 1.5), 12: H(8, 12, 4, 1.6),
      13: H(9, 13, 4, 1.7, "Peak flowering — monitor closely"), 14: H(9, 14, 5, 1.8),
      15: H(10, 15, 5, 1.9), 16: H(11, 16, 5, 2.0),
    },
  },
  ehg: {
    seedling: { 1: E(5, 2, 0), 2: E(7, 3, 0) },
    veg: { 1: E(10, 7, 0), 2: E(12, 8, 0), 3: E(15, 10, 0), 4: E(15, 10, 3) },
    flower: { 1: E(12, 5, 12), 2: E(10, 3, 15), 3: E(10, 2, 17), 4: E(8, 2, 17), 5: E(8, 1, 17), 6: E(8, 0, 15), 7: E(5, 0, 12), 8: E(5, 0, 10) },
    flush: { 1: E(0, 0, 0), 2: E(0, 0, 0) },
  },
  gh: {
    seedling: { 1: G(0.5, 0.5, 0), 2: G(1, 0.75, 0) },
    veg: { 1: G(1.5, 1, 0.5), 2: G(2, 1.25, 0.5), 3: G(2.5, 1.5, 0.5), 4: G(2.5, 2, 1) },
    flower: {
      1: G(2.5, 2.5, 2), 2: G(2.5, 2, 2.5), 3: G(2, 2, 3), 4: G(2, 1.5, 3.5),
      5: G(2, 1.5, 4), 6: G(1.5, 1, 4), 7: G(1.5, 0.75, 4), 8: G(1, 0.5, 3),
    },
    flush: { 1: G(0, 0, 0), 2: G(0, 0, 0) },
  },
};

const LINE_INFO = {
  hortimix: {
    source: "Hortimix Nutrient Preparation & Usage Guide",
    mixing_order: ["hortimix_a", "hortimix_b", "hortimix_c"],
    ph_range: "5.5 – 6.5",
    mixing_instructions: [
      "Never mix nutrient concentrates together.",
      "Add Part A to the water, stir. Then add Part B, stir. Then add MKP if used, stir.",
      "Always adjust pH after adding nutrients.",
      "Avoid adding pH Up and pH Down multiple times in the same solution.",
    ],
    ec_guide: [{ crop: "Lettuce", range: "max ≈ 1.2" }, { crop: "Tomatoes", range: "2 – 5" }],
    concentrate_prep: [
      { product: "Part A", recipe: "525 g in 5 L of fresh water; shake until fully dissolved." },
      { product: "Part B", recipe: "350 g in 5 L of fresh water; shake until fully dissolved." },
      { product: "MKP", recipe: "125 g in 5 L of water; store in a cool, dark place." },
    ],
  },
  ehg: { source: "Default schedule (not from an official guide)", mixing_order: ["ehg_micro", "ehg_grow", "ehg_bloom"], ph_range: "5.5 – 6.5" },
  gh: { source: "Default schedule (not from an official guide)", mixing_order: ["gh_micro_soft", "gh_micro_hard", "gh_grow", "gh_bloom"], ph_range: "5.5 – 6.5" },
};

function ppmPerUnit(pid, el) {
  const p = PRODUCTS[pid];
  const comp = p.composition[el] || 0;
  if (!comp) return 0;
  if (p.kind === "concentrate") return (comp * p.sachet_g) / CONCENTRATE_VOLUME_ML;
  return p.dose_unit === "per_10L" ? comp / 10 : comp;
}
const mlToTank = (pid, dose, tankL) => (PRODUCTS[pid].dose_unit === "per_10L" ? (dose * tankL) / 10 : dose * tankL);

function analyzePh(phWater, stage, tankL, buffer) {
  if (phWater == null || Number.isNaN(phWater) || phWater < 0 || phWater > 14) return null;
  const [tmin, tmax] = STAGE_PH_RANGES[stage] || [5.8, 6.2];
  const mid = (tmin + tmax) / 2;
  if (!(buffer in BUFFER_FACTORS)) buffer = "medium";
  let status = "ok", delta = 0, base = 0, adjuster = null;
  if (phWater < tmin) { status = "low"; delta = mid - phWater; base = PH_UP_BASE; adjuster = "pH Up"; }
  else if (phWater > tmax) { status = "high"; delta = phWater - mid; base = PH_DOWN_BASE; adjuster = "pH Down"; }
  const ml = delta > 0 ? base * delta * BUFFER_FACTORS[buffer] * (tankL / 10) : 0;
  return {
    water_ph: phWater, target_min: tmin, target_max: tmax, target_mid: Math.round(mid * 100) / 100,
    buffer, status, delta: Math.round(delta * 100) / 100, estimated_ml: Math.round(ml * 10) / 10, adjuster_name: adjuster,
  };
}

function buildCatalog() {
  const names = [["hortimix", "Hortimix"], ["ehg", "EHG"], ["gh", "GH Flora Series"]];
  return {
    lines: names.map(([id, name]) => ({
      id, name,
      stages: ["seedling", "veg", "flower", "flush"].filter((s) => SCHEDULES[id][s]).map((s) => ({
        id: s, name: STAGE_NAMES[s],
        weeks: Object.keys(SCHEDULES[id][s]).map(Number).sort((a, b) => a - b),
        ph_range: `${STAGE_PH_RANGES[s][0]} – ${STAGE_PH_RANGES[s][1]}`,
      })),
    })),
    buffers: [
      { id: "soft", name: "Soft (RO / rain)" },
      { id: "medium", name: "Medium (tap)" },
      { id: "hard", name: "Hard (well / mineral)" },
    ],
  };
}

function computeMix({ line, stage, week, tank_l, water, buffer, ph_water }) {
  tank_l = Math.max(0.1, Math.min(100000, Number(tank_l) || 20));
  const sched = (SCHEDULES[line] || {})[stage]?.[week] || {};
  const resolved = {};
  for (const [k, v] of Object.entries(sched)) {
    if (k.startsWith("_")) continue;
    resolved[k === "gh_micro" ? `gh_micro_${water}` : k] = v;
  }
  const combined = Object.fromEntries(ELEMENTS.map((e) => [e, 0]));
  const products = [];
  for (const [pid, dose] of Object.entries(resolved)) {
    const prod = PRODUCTS[pid]; if (!prod) continue;
    const ppm = {};
    ELEMENTS.forEach((e) => { ppm[e] = dose * ppmPerUnit(pid, e); combined[e] += ppm[e]; });
    const entry = { id: pid, name: prod.name, short: prod.short, kind: prod.kind, dose, dose_unit: prod.dose_unit, ml_to_tank: mlToTank(pid, dose, tank_l), ppm };
    if (prod.kind === "concentrate") entry.g_powder_total = ((dose * prod.sachet_g) / CONCENTRATE_VOLUME_ML) * tank_l;
    products.push(entry);
  }
  const order = LINE_INFO[line]?.mixing_order || [];
  const idx = (id) => { const i = order.indexOf(id); return i < 0 ? 999 : i; };
  products.sort((a, b) => idx(a.id) - idx(b.id));

  const total_ppm = Object.values(combined).reduce((a, b) => a + b, 0);
  const pos = [combined.N, combined.P, combined.K].filter((x) => x > 0);
  const base = pos.length ? Math.min(...pos) : 0;
  const r = (x) => (base ? x / base : 0);
  return {
    line, stage, stage_name: STAGE_NAMES[stage] || stage, week, tank_l, water, buffer,
    products, combined, total_ppm,
    npk_ratio: { N: r(combined.N), P: r(combined.P), K: r(combined.K) },
    expected_ec: sched._ec ?? null, week_note: sched._note ?? null,
    line_info: LINE_INFO[line] || {},
    ph_analysis: analyzePh(ph_water, stage, tank_l, buffer),
  };
}
