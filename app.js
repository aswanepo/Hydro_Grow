const STORAGE_KEY = "ppm-calc-state-v6";
const state = { catalog: null, line: "hortimix", stage: "veg", week: 1, tank_l: 20, water: "soft", ph_water: null, buffer: "medium", tab: "ppm" };
let lastData = null;
const $ = (id) => document.getElementById(id);

function fmt(n) {
  if (!n) return "0";
  const a = Math.abs(n);
  if (a >= 100) return n.toFixed(0);
  if (a >= 10) return n.toFixed(1);
  if (a >= 1) return n.toFixed(2);
  return n.toFixed(3);
}
function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ line: state.line, stage: state.stage, week: state.week, tank_l: state.tank_l, water: state.water, ph_water: state.ph_water, buffer: state.buffer, tab: state.tab })); } catch {}
}
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    for (const k of ["line", "stage", "week", "tank_l", "water", "buffer", "tab"]) if (s[k]) state[k] = s[k];
    if (s.ph_water != null) state.ph_water = s.ph_water;
  } catch {}
}
async function fetchCatalog() { state.catalog = buildCatalog(); }
async function calculate() { return computeMix(state); }
const getLine = (id) => state.catalog.lines.find((l) => l.id === id);

function fill(sel, items, valueKey, labelFn) {
  sel.innerHTML = "";
  items.forEach((i) => { const o = document.createElement("option"); o.value = i[valueKey] ?? i; o.textContent = labelFn(i); sel.appendChild(o); });
}
function populateLines() {
  if (!state.catalog.lines.find((l) => l.id === state.line)) state.line = state.catalog.lines[0].id;
  fill($("line"), state.catalog.lines, "id", (l) => l.name);
  $("line").value = state.line;
}
function populateBuffers() {
  if (!state.catalog.buffers.find((b) => b.id === state.buffer)) state.buffer = "medium";
  fill($("buffer"), state.catalog.buffers, "id", (b) => b.name);
  $("buffer").value = state.buffer;
}
function populateStages() {
  const line = getLine(state.line); if (!line) return;
  fill($("stage"), line.stages, "id", (s) => `${s.name} (pH ${s.ph_range})`);
  if (!line.stages.find((s) => s.id === state.stage)) {
    state.stage = ["veg", "flower", "seedling", "flush"].find((p) => line.stages.find((s) => s.id === p)) || line.stages[0]?.id;
  }
  $("stage").value = state.stage;
}
function populateWeeks() {
  const stage = getLine(state.line)?.stages.find((s) => s.id === state.stage); if (!stage) return;
  fill($("week"), stage.weeks, null, (w) => `Week ${w}`);
  if (!stage.weeks.includes(state.week)) state.week = stage.weeks[0];
  $("week").value = state.week;
}
const toggleWater = () => { $("water-field").style.display = state.line === "gh" ? "" : "none"; };

function phCard(pa) {
  const st = pa ? pa.status : "unset";
  const badge = { ok: "In range", low: "Too low", high: "Too high", unset: "Waiting for pH" }[st];
  let main = `<div class="ph-main"><span class="ph-val ${st}">${pa ? pa.water_ph.toFixed(1) : "–"}</span>`;
  let text;
  if (!pa) {
    text = "Enter your source water pH to see which adjuster to use and how much.";
  } else if (st === "ok") {
    main += `<span class="ph-dose">No adjustment needed</span>`;
    text = `Target ${pa.target_min}–${pa.target_max}. Nutrients can shift pH a little, so measure again after mixing.`;
  } else {
    main += `<span class="ph-dose">${pa.adjuster_name}: <b>${fmt(pa.estimated_ml)} mL</b></span>`;
    text = `Target ${pa.target_min}–${pa.target_max} (aim for ${pa.target_mid}). Estimated for ${pa.buffer} buffer, ΔpH ${pa.delta}. Add in small steps, stir, wait 15 min, re-measure.`;
  }
  return `<div class="card ph ${st}"><div class="ph-head"><h2>pH adjustment</h2><span class="badge ${st}">${badge}</span></div>${main}</div><p class="ph-text">${text}</p></div>`;
}

function chips(obj) {
  const h = Object.entries(obj).filter(([, v]) => v).map(([el, v]) => `<span class="chip">${el}<b>${fmt(v)}</b></span>`).join("");
  return h ? `<div class="chips">${h}</div>` : `<p class="empty">No nutrients in this schedule.</p>`;
}
function tabPpm(d) {
  let h = `<div class="sub">Combined, ppm</div>${chips(d.combined)}`;
  d.products.forEach((p) => {
    if (Object.values(p.ppm).reduce((a, b) => a + b, 0) === 0) return;
    h += `<div class="sub">${p.short}</div>${chips(p.ppm)}`;
  });
  return h;
}
function tabMix(d) {
  const i = d.line_info || {};
  let h = "";
  if (i.mixing_instructions?.length) h += `<div class="sub">Mixing order</div><ol class="steps">${i.mixing_instructions.map((t) => `<li>${t}</li>`).join("")}</ol>`;
  if (i.ph_range) h += `<p class="meta"><b>pH range:</b> ${i.ph_range}</p>`;
  if (i.ec_guide?.length) h += `<p class="meta"><b>Crop E.C.:</b> ${i.ec_guide.map((g) => `${g.crop} ${g.range}`).join(" · ")}</p>`;
  if (i.concentrate_prep?.length) h += `<div class="sub">Stock solutions</div><ul class="steps">${i.concentrate_prep.map((c) => `<li><b>${c.product}:</b> ${c.recipe}</li>`).join("")}</ul>`;
  if (i.source) h += `<p class="meta">Source: ${i.source}</p>`;
  return h || `<p class="empty">No instructions for this line.</p>`;
}

function renderResults(d) {
  lastData = d;
  const n = d.npk_ratio;
  let html = `<div class="stats">
    <div class="stat hero"><div class="k">Total PPM</div><div class="v">${fmt(d.total_ppm)}</div></div>
    <div class="stat"><div class="k">Expected E.C.</div><div class="v">${d.expected_ec ?? "–"}</div></div>
    <div class="stat"><div class="k">N : P : K</div><div class="v">${fmt(n.N)} : ${fmt(n.P)} : ${fmt(n.K)}</div></div>
    <div class="stat hide-m"><div class="k">Tank</div><div class="v">${fmt(d.tank_l)} <small>L</small></div></div>
    <div class="stat hide-m"><div class="k">Stage</div><div class="v" style="font-size:1rem">${d.stage_name}<small> · wk ${d.week}</small></div></div>
    ${d.week_note ? `<div class="note">${d.week_note}</div>` : ""}
  </div><div class="body"><div class="col"><div class="card mix-card"><h2>Add to the ${fmt(d.tank_l)} L tank</h2><div class="scroll"><table class="mix"><thead><tr><th>Product</th><th class="hide-m">Dose</th><th class="r">Measure out</th><th class="r hide-m">Powder</th></tr></thead><tbody>`;
  d.products.forEach((p) => {
    const unit = p.dose_unit === "per_L" ? "mL/L" : "mL/10 L";
    html += `<tr><td class="name">${p.name}</td><td class="dim hide-m">${fmt(p.dose)} ${unit}</td><td class="ml">${fmt(p.ml_to_tank)} mL</td><td class="dim hide-m" style="text-align:right">${p.kind === "concentrate" ? fmt(p.g_powder_total) + " g" : "–"}</td></tr>`;
  });
  html += `</tbody></table></div></div></div><div class="col">${phCard(d.ph_analysis)}
    <div class="card tabs-card"><div class="tabs" role="tablist">
      <button class="tab ${state.tab === "ppm" ? "on" : ""}" data-tab="ppm" role="tab">PPM per element</button>
      <button class="tab ${state.tab === "mix" ? "on" : ""}" data-tab="mix" role="tab">How to mix</button>
    </div><div class="scroll" id="tabbody">${state.tab === "ppm" ? tabPpm(d) : tabMix(d)}</div></div></div></div>`;
  $("results").innerHTML = html;
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { state.tab = b.dataset.tab; saveState(); renderResults(lastData); }));
}

async function refresh() {
  state.line = $("line").value;
  state.stage = $("stage").value;
  state.week = parseInt($("week").value, 10);
  state.tank_l = parseFloat($("tank").value) || 20;
  state.water = $("water").value;
  state.buffer = $("buffer").value;
  const raw = $("ph_water").value;
  state.ph_water = raw === "" ? null : parseFloat(raw);
  saveState();
  renderResults(await calculate());
}

async function init() {
  loadState();
  await fetchCatalog();
  populateLines(); populateStages(); populateWeeks(); populateBuffers(); toggleWater();
  $("tank").value = state.tank_l;
  $("water").value = state.water;
  if (state.ph_water != null) $("ph_water").value = state.ph_water;

  $("line").addEventListener("change", () => { state.line = $("line").value; populateStages(); populateWeeks(); toggleWater(); refresh(); });
  $("stage").addEventListener("change", () => { state.stage = $("stage").value; populateWeeks(); refresh(); });
  ["week", "buffer", "water"].forEach((id) => $(id).addEventListener("change", refresh));
  ["tank", "ph_water"].forEach((id) => $(id).addEventListener("input", refresh));
  await refresh();
}
init();
