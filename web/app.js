import { createCalc } from "./calc.js?v=e1fe888";
import { createSpeedView } from "./speed.js?v=e1fe888";
import { createAnalysisView } from "./analysis.js?v=e1fe888";
import { spriteImg } from "./sprites.js?v=e1fe888";
import { announce, keepFocus, settle } from "./ui.js?v=e1fe888";

const STATS = [["hp", "HP"], ["at", "Atk"], ["df", "Def"], ["sa", "SpA"], ["sd", "SpD"], ["sp", "Spe"]];
const SL = Object.fromEntries(STATS);
const PIKA_KEY = { hp: "hp", atk: "at", def: "df", spa: "sa", spd: "sd", spe: "sp" }; // Pikalytics -> NCP
const MAX_SP = 32, MAX_TOTAL = 66, TEAM_SIZE = 6;
const STATUSES = ["Healthy", "Burned", "Paralyzed", "Poisoned", "Badly Poisoned", "Asleep", "Frozen"];
// Modificadores por lado. singleTarget: los ataques en area DE ESE LADO dan a un solo objetivo (calc.js lo pasa a NCP).
const SIDE_FLAGS = [["helpingHand", "Helping Hand", "Helping Hand boosts this side's attacks"], ["reflect", "Reflect", ""], ["lightScreen", "Light Screen", ""],
  ["auroraVeil", "Aurora Veil", ""], ["friendGuard", "Friend Guard", "An ally with Friend Guard protects this side"],
  ["tailwind", "Tailwind", "Doubles this side's Speed (affects Gyro Ball, Electro Ball, Wind Rider…)"],
  ["singleTarget", "Single target", "This side's spread moves (Heat Wave, Earthquake…) hit only one target: no 0.75× spread penalty"]];
const spr = (forme, cls, alt) => (D?.pokedex[forme] ? spriteImg(forme, D.baseOf, cls, alt) : "");
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let index = { ranking: [], downloaded: [] };
let calc = null, D = null, ABIL = {}, speed = null, analysis = null;
const sets = { moves: new Set(), items: new Set(), abilities: new Set() };
const cache = new Map();

// ---------- almacenamiento ----------
const uid = () => Math.random().toString(36).slice(2, 10);
const load = (k, def) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? def; } catch { return def; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let state = load("ctb-teams", null);
if (!state?.teams?.length) {
  const old = load("ctb-team", []);
  const t = { id: uid(), name: "Team 1", members: old.map((p) => ({ ...p, forme: p.forme || p.name })) };
  state = { active: t.id, teams: [t] };
}
if (!state.teams.some((t) => t.id === state.active)) state.active = state.teams[0].id;
let cs = load("ctb-calc", { a: null, b: null, field: { a: {}, b: {} }, sel: { side: "a", i: 0 } });
cs.field = cs.field || {}; cs.field.a = cs.field.a || {}; cs.field.b = cs.field.b || {}; cs.sel = cs.sel || { side: "a", i: 0 };
const save = () => { store("ctb-teams", state); store("ctb-calc", cs); };
const team = () => state.teams.find((t) => t.id === state.active);
const members = () => team().members;

// ---------- nombres: Pikalytics / Showdown <-> calculadora ----------
const isMega = (f) => /^Mega /.test(f);
function sdName(forme) { // "Mega Raichu Y" -> "Raichu-Mega-Y"
  const base = D.baseOf[forme] || forme;
  if (!isMega(forme)) return forme;
  const suf = forme.slice(5 + base.length).trim();
  return `${base}-Mega${suf ? "-" + suf : ""}`;
}
function pikaToNcp(name) {
  if (D.pokedex[name]) return name;
  const m = name.match(/^(.+?)-Mega(?:-(.+))?$/);
  if (m) { const f = `Mega ${m[1]}${m[2] ? " " + m[2] : ""}`; if (D.pokedex[f]) return f; }
  // Forma por defecto con sufijo en NCP: "Tatsugiri" -> "Tatsugiri-Curly"
  return Object.keys(D.pokedex).find((k) => k.startsWith(name + "-") && D.baseOf[k] === k) || null;
}
async function fetchPika(name) {
  if (cache.has(name)) return cache.get(name);
  let d = null;
  if (index.downloaded.includes(name)) {
    try { const r = await fetch(`data/pokemon/${encodeURIComponent(name)}.json`, { cache: "no-cache" }); if (r.ok) d = await r.json(); } catch {}
  }
  cache.set(name, d);
  return d;
}
async function pikaFor(forme) {
  const base = D.baseOf[forme] || forme, root = base.split("-")[0];
  for (const n of [sdName(forme), base, ...(D.pokedex[root] ? [] : [root])]) { const d = await fetchPika(n); if (d) return d; }
  return null;
}
async function abilitiesFor(forme) {
  const d = isMega(forme) ? null : await pikaFor(forme);
  const list = [...(ABIL[sdName(forme)] || []), ...(d?.abilities || []).filter((a) => a.ingame || a.tournament).map((a) => a.name), D.pokedex[forme]?.ab];
  return [...new Set(list.filter((a) => a && sets.abilities.has(a)))];
}
const resolveSpecies = (text) => { const t = text.trim().toLowerCase(); return Object.keys(D.pokedex).find((k) => k.toLowerCase() === t) || null; };

// ---------- estadisticas ----------
function statTotal(forme, stat, sp, nature) {
  const b = D.pokedex[forme]?.bs?.[stat] ?? 0;
  sp = +sp || 0;
  if (stat === "hp") return b === 1 ? 1 : Math.floor((b * 2 + 31) * 50 / 100) + 60 + sp;
  const [plus, minus] = D.natures[nature] || ["", ""];
  const mod = plus === stat && minus !== stat ? 1.1 : minus === stat && plus !== stat ? 0.9 : 1;
  return Math.floor((Math.floor((b * 2 + 31) * 50 / 100) + 5 + sp) * mod);
}
const totalSp = (p) => STATS.reduce((a, [k]) => a + (+p.sps?.[k] || 0), 0);
const types = (forme) => [D.pokedex[forme]?.t1, D.pokedex[forme]?.t2].filter(Boolean);

// ---------- sets ----------
function parseStatPoints(str) {
  const o = {}, map = { HP: "hp", Atk: "at", Def: "df", SpA: "sa", SpD: "sd", Spe: "sp" };
  for (const m of String(str || "").matchAll(/(\d+)\s*(HP|Atk|Def|SpA|SpD|Spe)/g)) o[map[m[2]]] = Math.min(MAX_SP, +m[1]);
  return o;
}
const clean = (p) => ({ forme: p.forme, nature: p.nature, ability: p.ability, item: p.item, moves: [...p.moves], sps: { ...p.sps } });
/** Forma Mega cuya piedra es `item` (p. ej. Dragonite + Dragoninite -> Mega Dragonite), o null. */
const megaForItem = (forme, item) => (!item || isMega(forme) ? null : D.formesOf(forme).find((f) => isMega(f) && calc.formeDefaults(f).item === item) || null);
/** Set que trae NCP para esa forma (para una Mega, el que lleve su piedra si lo hay), o null. */
function ncpSet(forme) {
  const list = Object.values(D.sets[forme] || D.sets[D.baseOf[forme]] || {});
  const b = list.find((x) => isMega(forme) && x.item === D.megaStone[forme]) || list[0];
  return b ? { item: b.item || "", ability: b.ability || "", nature: b.nature || "Hardy", moves: [...(b.moves || [])], sps: { ...b.sps } } : null;
}
/** Set mas usado segun Pikalytics; si no tiene datos de ese Pokemon, el de NCP (salvo metaOnly, para las tablas de meta). */
async function defaultSet(forme, { metaOnly = false } = {}) {
  const d = await pikaFor(forme);
  const b = d?.builds?.[0];
  let s;
  if (b) s = { item: b.item || "", ability: b.ability || "", nature: b.nature || "Hardy", moves: [...(b.moves || [])], sps: parseStatPoints(b.stat_points) };
  else if (d) {
    const sps = {};
    for (const [k, v] of Object.entries(d.spreads?.[0]?.spread || {})) if (PIKA_KEY[k]) sps[PIKA_KEY[k]] = v;
    s = { item: d.items?.[0]?.name || "", ability: d.abilities?.[0]?.name || "", nature: d.natures?.[0]?.name || "Hardy", moves: (d.moves || []).slice(0, 4).map((m) => m.name), sps };
  } else s = (!metaOnly && ncpSet(forme)) || { item: "", ability: "", nature: "Hardy", moves: [], sps: {} };
  forme = megaForItem(forme, s.item) || forme; // si el set mas usado lleva la Mega Stone, ya en forma Mega
  const fd = calc.formeDefaults(forme);
  if (isMega(forme)) { s.ability = fd.ability; s.item = fd.item; }
  const abs = await abilitiesFor(forme);
  if (!abs.includes(s.ability)) s.ability = abs.includes(fd.ability) ? fd.ability : abs[0] || "";
  s.moves = [0, 1, 2, 3].map((i) => s.moves[i] || "");
  return { forme, ...s };
}

// ---------- fichas (equipo y calculadora comparten el mismo formulario) ----------
const NO_ITEM = "None"; // solo en pantalla: en los datos, sin objeto es ""
function formeLabel(f) {
  const base = D.baseOf[f] || f;
  return f === base ? "Normal" : f.replace(base, "").replace(/^[\s-]+/, "").trim() || f;
}
function natureOptions(cur) {
  return Object.keys(D.natures).sort().map((n) => {
    const [a, b] = D.natures[n]; const l = a && a !== b ? ` (+${SL[a]} -${SL[b]})` : "";
    return `<option value="${n}"${n === cur ? " selected" : ""}>${n}${l}</option>`;
  }).join("");
}
// En un <datalist>, Firefox enseña solo el label de la opcion (Chrome y Edge, valor y label): ahi el label lleva tambien el nombre.
const LABEL_ONLY = /Firefox\//.test(navigator.userAgent);
async function cardHtml(p, key, { removable = false, extra = "" } = {}) {
  const d = await pikaFor(p.forme);
  const metaMoves = (d?.moves || []).map((m) => m.name);
  const moveList = [...(d?.moves || []).map((m) => `<option value="${esc(m.name)}" label="${LABEL_ONLY ? esc(m.name) + " · " : ""}meta ${m.ingame ?? m.tournament}%">`),
    ...D.moves.filter((m) => !metaMoves.includes(m)).map((m) => `<option value="${esc(m)}">`)].join("");
  const formes = D.formesOf(p.forme);
  const abs = await abilitiesFor(p.forme);
  if (p.ability && !abs.includes(p.ability)) abs.unshift(p.ability);
  const mv = (j) => `<input data-f="move${j}" list="dl-mv-${key}" value="${esc(p.moves[j])}" placeholder="Move ${j + 1}" aria-label="Move ${j + 1}">`;
  return `<div class="card ty-${(types(p.forme)[0] || "").toLowerCase()}" data-k="${key}" role="group" aria-label="${esc(p.forme)}">
    <div class="chead">${removable ? `<button class="sprbtn" data-details title="Details" aria-label="Details for ${esc(p.forme)}">${spr(p.forme, "spr-c")}</button>` : spr(p.forme, "spr-c")}<div>
    <div class="r r1">
      <input class="name" data-f="species" list="dl-species" value="${esc(D.baseOf[p.forme] || p.forme)}" title="Pokémon" aria-label="Pokémon">
      ${formes.length > 1 ? `<select data-f="forme" title="Forme" aria-label="Forme">${formes.map((f) => `<option value="${esc(f)}"${f === p.forme ? " selected" : ""}>${esc(formeLabel(f))}</option>`).join("")}</select>` : "<span></span>"}
      <select data-f="nature" title="Nature" aria-label="Nature">${natureOptions(p.nature)}</select>
      ${removable ? `<button data-rm title="Remove" aria-label="Remove ${esc(p.forme)}">×</button>` : "<span></span>"}
    </div>
    <div class="types">${types(p.forme).map((t) => `<span class="t">${t}</span>`).join("")}</div>
    </div></div>
    <div class="r lbl"><span>Ability</span><span>Item</span></div>
    <div class="r">
      <select data-f="ability" title="Ability" aria-label="Ability">${abs.map((a) => `<option${a === p.ability ? " selected" : ""}>${esc(a)}</option>`).join("")}</select>
      <input data-f="item" list="dl-items" value="${esc(p.item || NO_ITEM)}" placeholder="Item" aria-label="Item">
    </div>
    <div class="r lbl"><span>Moves</span></div>
    <div class="r">${mv(0)}${mv(1)}</div>
    <div class="r">${mv(2)}${mv(3)}</div>
    <datalist id="dl-mv-${key}">${moveList}</datalist>
    <div class="stats">${STATS.map(([k, l]) => `<div><label data-l="${k}" for="sp-${key}-${k}">${l}</label><input id="sp-${key}-${k}" aria-label="${l} stat points" type="number" min="0" max="${MAX_SP}" data-sp="${k}" value="${p.sps?.[k] || 0}"><b data-tot="${k}"></b></div>`).join("")}</div>
    <div class="foot"><span class="muted" data-sptotal></span><span class="muted">Level 50</span></div>
    ${extra}
  </div>`;
}
function refreshCard(el, p) {
  const [plus, minus] = D.natures[p.nature] || ["", ""];
  for (const [k] of STATS) {
    el.querySelector(`[data-tot="${k}"]`).textContent = statTotal(p.forme, k, p.sps?.[k], p.nature);
    el.querySelector(`[data-l="${k}"]`).className = plus && plus !== minus ? (k === plus ? "plus" : k === minus ? "minus" : "") : "";
  }
  const tot = totalSp(p), sp = el.querySelector("[data-sptotal]");
  sp.textContent = `Stat points: ${tot}/${MAX_TOTAL}`;
  sp.classList.toggle("over", tot > MAX_TOTAL);
  const check = (sel, set) => el.querySelectorAll(sel).forEach((inp) => inp.classList.toggle("bad", !!inp.value && !set.has(inp.value)));
  check('[data-f^="move"]', sets.moves); check('[data-f="item"]', sets.items);
  const lr = el.querySelector("[data-lr]"); // solo en la calculadora
  if (lr) lr.hidden = !p.moves.includes("Last Respects");
  const ab = el.querySelector("[data-abon]"), def = calc.toggleDefault(p.ability); // tambien solo en la calculadora
  if (ab) {
    ab.hidden = def === null;
    ab.title = ABILITY_ON_HINT[p.ability] || "";
    ab.querySelector("span").textContent = `${p.ability} active`;
    ab.querySelector("input").checked = p.abilityOn ?? !!def;
  }
}
// Casilla "activa" de la calculadora: lo que hace cada habilidad cuando esta marcada.
const ABILITY_ON_HINT = { "Flash Fire": "Fire moves are boosted (it was hit by a Fire move)", Stakeout: "The target has just switched in",
  "Slow Start": "Attack and Speed are halved", Protean: "Its type changes to the move's type", Libero: "Its type changes to the move's type" };
/** Aplica un cambio de formulario a p. Devuelve el nuevo p y si hay que redibujar la ficha entera. */
async function applyChange(p, target) {
  const f = target.dataset.f, sp = target.dataset.sp, v = target.value;
  if (sp) {
    const n = Math.max(0, Math.min(MAX_SP, Math.round(+v) || 0));
    target.value = n; p.sps = { ...p.sps, [sp]: n };
    return { p };
  }
  if (f === "species") {
    const forme = resolveSpecies(v);
    if (!forme) { target.classList.add("bad"); return null; }
    if (forme === p.forme || (forme === D.baseOf[p.forme] && D.formesOf(forme).includes(p.forme))) { target.classList.remove("bad"); return null; }
    return { p: await defaultSet(forme), full: true };
  }
  if (f === "forme") {
    const oldStone = isMega(p.forme) ? calc.formeDefaults(p.forme).item : null;
    p.forme = v;
    const fd = calc.formeDefaults(v), abs = await abilitiesFor(v);
    if (isMega(v)) { p.ability = fd.ability; p.item = fd.item; }
    else {
      const d = await pikaFor(v);
      p.ability = abs.includes(d?.abilities?.[0]?.name) ? d.abilities[0].name : abs.includes(fd.ability) ? fd.ability : abs[0] || "";
      if (p.item === oldStone) p.item = d?.items?.find((x) => !/ite( [XYZ])?$/.test(x.name))?.name || "";
    }
    return { p, full: true };
  }
  if (f?.startsWith("move")) p.moves[+f.slice(4)] = v.trim();
  else if (f === "item") { p.item = v.trim() === NO_ITEM ? "" : v.trim(); target.value = p.item || NO_ITEM; }
  else if (f) p[f] = v.trim();
  return { p };
}

/** Cambio de puntos de estadistica: inmediato (sin esperar al calculo). */
function onSpInput(t, p, card) {
  const n = Math.max(0, Math.min(MAX_SP, Math.round(+t.value) || 0));
  if (t.value !== "" && +t.value !== n) t.value = n;
  p.sps = { ...p.sps, [t.dataset.sp]: n };
  refreshCard(card, p);
}

// ---------- campos con autocompletado: al entrar se vacian para escribir directamente ----------
document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (!t.matches?.("input[list]")) return;
  t.dataset.prev = t.value; delete t.dataset.typed;
  if (t.dataset.ph === undefined) t.dataset.ph = t.placeholder;
  if (t.value) { t.placeholder = t.value; t.value = ""; }
});
document.addEventListener("input", (e) => { if (e.target.matches?.("input[list]")) e.target.dataset.typed = "1"; }, true);
function canonical(t, v) { // valor valido con sus mayusculas correctas, o null
  const f = t.dataset.f || "", lc = v.trim().toLowerCase();
  const find = (list) => list.find((x) => x.toLowerCase() === lc) || null;
  if (f === "species" || t.dataset.pick !== undefined) return resolveSpecies(v);
  if (f === "item") return find([NO_ITEM, ...D.items]);
  if (f.startsWith("move")) return find(D.moves);
  return v;
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!t.matches?.("input[list]")) return;
  if (!t.dataset.typed) { e.stopImmediatePropagation(); t.value = t.dataset.prev || ""; return; }
  if (t.value.trim() === "") { if (t.dataset.f === "species") { e.stopImmediatePropagation(); t.value = t.dataset.prev || ""; } return; }
  const c = D && canonical(t, t.value);
  if (!c) { e.stopImmediatePropagation(); t.value = t.dataset.prev || ""; t.classList.remove("bad"); delete t.dataset.typed; return; }
  t.value = c;
}, true);
document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (!t.matches?.("input[list]")) return;
  t.placeholder = t.dataset.ph || "";
  if (!t.dataset.typed) t.value = t.dataset.prev || "";
  else if (t.value === "" && t.dataset.prev) t.dispatchEvent(new Event("change", { bubbles: true })); // vaciado a proposito
  else if (t.value && D && !canonical(t, t.value)) t.value = t.dataset.prev || ""; // a medias: volver al anterior
  delete t.dataset.typed;
});

// ---------- ranking ----------
function renderRanking() {
  const q = $("#search").value.trim().toLowerCase();
  const rows = index.ranking.filter((p) => !q || p.name.toLowerCase().includes(q));
  $("#ranking").innerHTML = !rows.length ? '<span class="muted">No matches</span>' : '<div class="rk-head"><span>#</span><span>Usage</span></div>' + rows.map((p) => `
    <div class="rk" data-n="${esc(p.name)}">
      <span class="pos">${p.rank ?? ""}</span>${spr(pikaToNcp(p.name), "spr-xs")}<button class="n" data-open title="Details"><span>${esc(p.name)}</span><span class="tl">${(p.types || []).map((t) => `<span class="t">${esc(t)}</span>`).join(" ")}</span></button>
      <span class="u">${p.usage ?? ""}%</span><button data-add="${esc(p.name)}" title="Add to team" aria-label="Add ${esc(p.name)} to team">+</button>
    </div>`).join("");
}
$("#ranking").addEventListener("click", (e) => {
  const add = e.target.closest("[data-add]");
  if (add) { const f = pikaToNcp(add.dataset.add); return f ? addForme(f) : alert(`The calculator doesn't know "${add.dataset.add}".`); }
  const row = e.target.closest(".rk");
  if (row) openDetail(e, `#ranking .rk[data-n="${CSS.escape(row.dataset.n)}"] [data-open]`, pikaToNcp(row.dataset.n) || row.dataset.n, row.dataset.n);
});
$("#search").addEventListener("input", () => { renderRanking(); announce(`${$("#ranking").querySelectorAll(".rk").length} Pokémon`); });

// ---------- detalle ----------
function bars(list, key = "ingame") {
  return (list || []).slice(0, 8).map((x) => {
    const v = x[key] ?? x.tournament ?? x.usage ?? 0;
    return `<div class="bar"><span title="${esc(x.name)}">${esc(x.name)}</span><i style="width:${Math.min(100, v)}px"></i><span>${v}%</span></div>`;
  }).join("");
}
const DETAIL_EMPTY = $("#detail").innerHTML;
let detailFrom = null; // selector del control que abrio Details: al cerrarlo, el foco vuelve ahi
/** Abre Details. Con teclado (e.detail === 0) el foco pasa al panel, que esta lejos en el orden de tabulacion. */
async function openDetail(e, from, forme, pikaName) {
  if (from) detailFrom = from;
  const keyboard = e.detail === 0;
  await showDetail(forme, pikaName);
  if (keyboard) $("#detail-title").focus(); else announce(`Details: ${forme}`);
}
async function showDetail(forme, pikaName) {
  const box = $("#detail");
  box.classList.remove("muted");
  const known = !!D.pokedex[forme];
  const d = pikaName ? await fetchPika(pikaName) : known ? await pikaFor(forme) : null;
  const r = index.ranking.find((p) => p.name === (pikaName || d?.pokemon));
  const bs = known ? D.pokedex[forme].bs : {};
  let html = `${spr(forme, "spr spr-detail")}<b>${esc(forme)}</b> ${known ? types(forme).map((t) => `<span class="t">${t}</span>`).join("") : ""}
    <div class="muted">${STATS.map(([k, l]) => bs[k] !== undefined ? `${l} ${bs[k]}` : "").filter(Boolean).join(" · ")}</div>`;
  if (known) html += `<div class="muted">Abilities: ${(await abilitiesFor(forme)).map(esc).join(", ")}</div>`;
  if (r || d) html += `<div class="muted">Usage ${(d?.usage ?? r?.usage) ?? "?"}% · win ${(d?.win_rate ?? r?.win_rate) ?? "?"}%${d?.tier ? " · tier " + esc(d.tier) : ""}</div>`;
  if (d) {
    html += `<div class="dl">Moves (in-game %)</div>${bars(d.moves)}
      <div class="dl">Items</div>${bars(d.items)}
      <div class="dl">Abilities</div>${bars(d.abilities)}
      <div class="dl">Spreads</div>${(d.spreads || []).slice(0, 6).map((s) => `<div class="bar"><span style="width:auto">${Object.entries(s.spread).filter(([, v]) => v).map(([k, v]) => `${v} ${k.toUpperCase()}`).join(" / ")}</span><span>${s.usage}%</span></div>`).join("")}
      <div class="dl">Teammates</div><div class="chips">${(d.teammates || []).slice(0, 12).map((t) => `<button data-tm="${esc(t.name)}">${esc(t.name)} ${Math.round(t.usage)}%</button>`).join("")}</div>`;
  } else html += `<p class="muted">No Pikalytics details downloaded for this Pokémon.</p>`;
  if (known) html += `<div class="row"><button data-addf="${esc(forme)}">Add to team</button></div>`;
  box.innerHTML = html;
  $("#detail-close").hidden = false;
}
$("#detail-panel").addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#detail-close").hidden) $("#detail-close").click(); });
$("#detail-close").addEventListener("click", () => {
  $("#detail").innerHTML = DETAIL_EMPTY; $("#detail").classList.add("muted"); $("#detail-close").hidden = true;
  ((detailFrom && $(detailFrom)) || $("#search")).focus({ preventScroll: true });
});
$("#detail").addEventListener("click", async (e) => {
  const a = e.target.closest("[data-addf]"); if (a) return addForme(a.dataset.addf);
  const t = e.target.closest("[data-tm]"); if (t) openDetail(e, null, pikaToNcp(t.dataset.tm) || t.dataset.tm, t.dataset.tm);
});

// ---------- equipo ----------
async function addForme(forme) {
  if (!D.pokedex[forme]) return alert(`Unknown Pokémon: ${forme}`);
  if (members().length >= TEAM_SIZE) return alert("The team already has 6 Pokémon.");
  members().push(await defaultSet(forme));
  save(); renderTeam();
  announce(`${members().at(-1).forme} added to team (${members().length} of ${TEAM_SIZE})`);
}
async function renderTeam() {
  const ms = members();
  await settle();
  const html = await Promise.all(ms.map((p, i) => cardHtml(p, "t" + i, { removable: true })));
  if (ms.length < TEAM_SIZE) html.push(`<div class="card slot"><input class="name" data-pick list="dl-species" placeholder="Pokémon ${ms.length + 1}" autocomplete="off" aria-label="Pokémon ${ms.length + 1}"></div>`);
  keepFocus($("#team"), () => { $("#team").innerHTML = html.join(""); });
  $("#team").querySelectorAll(".card[data-k]").forEach((el) => refreshCard(el, ms[+el.dataset.k.slice(1)]));
  renderTeamSelect();
  renderLoadSelects();
}
async function rerenderTeamCard(i) {
  await settle();
  const tmp = document.createElement("div");
  tmp.innerHTML = await cardHtml(members()[i], "t" + i, { removable: true });
  keepFocus($("#team"), () => $(`#team .card[data-k="t${i}"]`).replaceWith(tmp.firstElementChild));
  refreshCard($(`#team .card[data-k="t${i}"]`), members()[i]);
  renderLoadSelects();
}
$("#team").addEventListener("click", async (e) => {
  const card = e.target.closest(".card[data-k]"); if (!card) return;
  const i = +card.dataset.k.slice(1);
  if (e.target.closest("[data-rm]")) {
    const [gone] = members().splice(i, 1); save();
    await renderTeam();
    // el foco pasa al siguiente Pokemon (no a su boton de quitar, para no borrarlo sin querer) o al hueco libre
    ($(`#team .card[data-k="t${i}"] [data-details]`) || $("#team .slot input")).focus({ preventScroll: true });
    return announce(`${gone.forme} removed from team`);
  }
  if (e.target.closest("[data-details]") || !e.target.closest("input,select,button,label")) openDetail(e, `#team .card[data-k="t${i}"] [data-details]`, members()[i].forme);
});
$("#team").addEventListener("input", (e) => {
  if (!e.target.dataset.sp) return;
  const card = e.target.closest(".card"), i = +card.dataset.k.slice(1);
  onSpInput(e.target, members()[i], card); save();
});
$("#team").addEventListener("change", async (e) => {
  if (e.target.dataset.sp) { if (e.target.value === "") { e.target.value = 0; } return; }
  if (e.target.dataset.pick !== undefined) { const f = resolveSpecies(e.target.value); if (f) await addForme(f); return; } // hueco vacio
  const card = e.target.closest(".card"); if (!card) return;
  const i = +card.dataset.k.slice(1);
  const r = await applyChange(members()[i], e.target); if (!r) return;
  members()[i] = r.p; save();
  if (r.full) await rerenderTeamCard(i); else refreshCard(card, r.p);
});

// ---------- gestion de equipos ----------
function renderTeamSelect() {
  $("#teamsel").innerHTML = state.teams.map((t) => `<option value="${t.id}"${t.id === state.active ? " selected" : ""}>${esc(t.name)} (${t.members.length})</option>`).join("");
}
$("#teamsel").addEventListener("change", (e) => { state.active = e.target.value; save(); renderTeam(); });
$("#t-new").addEventListener("click", () => {
  const name = prompt("Team name:", `Team ${state.teams.length + 1}`); if (name === null) return;
  const t = { id: uid(), name: name.trim() || `Team ${state.teams.length + 1}`, members: [] };
  state.teams.push(t); state.active = t.id; save(); renderTeam();
});
$("#t-rename").addEventListener("click", () => {
  const name = prompt("New name:", team().name); if (!name?.trim()) return;
  team().name = name.trim(); save(); renderTeamSelect(); renderLoadSelects();
});
$("#t-dup").addEventListener("click", () => {
  const t = { ...structuredClone(team()), id: uid(), name: team().name + " (copy)" };
  state.teams.push(t); state.active = t.id; save(); renderTeam();
});
$("#t-del").addEventListener("click", () => {
  if (!confirm(`Delete "${team().name}"? This can't be undone.`)) return;
  state.teams = state.teams.filter((t) => t.id !== state.active);
  if (!state.teams.length) state.teams.push({ id: uid(), name: "Team 1", members: [] });
  state.active = state.teams[0].id; save(); renderTeam();
});

// ---------- importar / exportar (formato Showdown) ----------
const SD = { hp: "HP", at: "Atk", df: "Def", sa: "SpA", sd: "SpD", sp: "Spe" };
function exportText(t) {
  return t.members.map((p) => {
    const name = isMega(p.forme) ? D.baseOf[p.forme] : p.forme;
    const sps = STATS.filter(([k]) => p.sps?.[k]).map(([k]) => `${p.sps[k]} ${SD[k]}`).join(" / ");
    return [`${name}${p.item ? " @ " + p.item : ""}`, p.ability && `Ability: ${p.ability}`, "Level: 50", sps && `EVs: ${sps}`, `${p.nature} Nature`,
      ...p.moves.filter(Boolean).map((m) => `- ${m}`)].filter(Boolean).join("\n");
  }).join("\n\n");
}
async function importText(text) {
  const out = [], errors = [];
  for (const block of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let [head, item = ""] = lines[0].split(" @ ");
    head = head.replace(/\s*\((M|F)\)\s*$/, "");
    const nick = head.match(/\(([^)]+)\)\s*$/);
    const species = (nick ? nick[1] : head).trim();
    const forme = resolveSpecies(species) || pikaToNcp(species);
    if (!forme) { errors.push(species); continue; }
    const p = { forme, item: item.trim().toLowerCase() === "none" ? "" : item.trim(), ability: "", nature: "Hardy", moves: [], sps: {} };
    for (const l of lines.slice(1)) {
      if (l.startsWith("Ability:")) p.ability = l.slice(8).trim();
      else if (/^(EVs|SPs):/.test(l)) p.sps = parseStatPoints(l);
      else if (/ Nature$/.test(l)) p.nature = l.replace(/ Nature$/, "");
      else if (l.startsWith("- ")) p.moves.push(l.slice(2).split(" / ")[0].trim());
    }
    const mega = megaForItem(forme, p.item);
    if (mega) { p.forme = mega; p.ability = calc.formeDefaults(mega).ability; }
    if (!p.ability) p.ability = calc.formeDefaults(p.forme).ability;
    p.moves = [0, 1, 2, 3].map((j) => p.moves[j] || "");
    out.push(p);
  }
  return { members: out.slice(0, TEAM_SIZE), errors };
}
$("#export").addEventListener("click", () => {
  $("#pastebox").hidden = false; $("#paste-ok").hidden = true;
  $("#paste").value = exportText(team()); $("#paste").select();
});
$("#t-import").addEventListener("click", () => {
  $("#pastebox").hidden = false; $("#paste-ok").hidden = false;
  $("#paste").value = ""; $("#paste").focus();
});
function closePaste() { // el foco vuelve al boton que lo abrio
  $("#pastebox").hidden = true;
  $($("#paste-ok").hidden ? "#export" : "#t-import").focus();
}
$("#paste-close").addEventListener("click", closePaste);
$("#pastebox").addEventListener("keydown", (e) => { if (e.key === "Escape") closePaste(); });
$("#paste-ok").addEventListener("click", async () => {
  const { members: ms, errors } = await importText($("#paste").value);
  if (!ms.length) return alert("Nothing to import." + (errors.length ? ` Unknown: ${errors.join(", ")}` : ""));
  const t = { id: uid(), name: prompt("Team name:", `Imported ${state.teams.length + 1}`) || `Imported ${state.teams.length + 1}`, members: ms };
  state.teams.push(t); state.active = t.id; save();
  closePaste(); renderTeam();
  announce(`Imported ${ms.length} Pokémon as ${t.name}`);
  if (errors.length) alert(`Skipped unknown Pokémon: ${errors.join(", ")}`);
});

// ---------- calculadora ----------
const AUTO_WEATHER = { "Drought": "Sun", "Drizzle": "Rain", "Sand Stream": "Sand", "Snow Warning": "Snow", "Orichalcum Pulse": "Sun",
  "Desolate Land": "Harsh Sun", "Primordial Sea": "Heavy Rain", "Delta Stream": "Strong Winds" };
const AUTO_TERRAIN = { "Grassy Surge": "Grassy", "Misty Surge": "Misty", "Electric Surge": "Electric", "Psychic Surge": "Psychic", "Hadron Engine": "Electric" };
/** Si la habilidad del Pokemon recien puesto/cambiado pone clima o terreno, aplicarlo (como al entrar en combate). */
function autoField(p) {
  const w = AUTO_WEATHER[p?.ability], t = AUTO_TERRAIN[p?.ability];
  if (w) cs.field.weather = w;
  if (t) cs.field.terrain = t;
  if (w || t) renderField();
}
const FIELD_OPTIONS = { weather: ["Sun", "Rain", "Sand", "Snow", ""], terrain: ["Grassy", "Psychic", "Electric", "Misty", ""] };
/** Clima y terreno: una opcion activa en cada uno. Los climas especiales (Harsh Sun...) solo salen si estan puestos. */
function renderField() {
  for (const [id, opts] of Object.entries(FIELD_OPTIONS)) {
    const cur = cs.field[id] || "";
    const list = opts.includes(cur) ? opts : [cur, ...opts];
    $("#" + id).innerHTML = list.map((v) => `<label><input type="radio" name="f-${id}" value="${esc(v)}"${v === cur ? " checked" : ""}><span>${esc(v || "None")}</span></label>`).join("");
  }
}
/** Special Order (Mega Tatsugiri) sube +1 SpA al entrar: se pone en su nivel al llegar a la calculadora y se quita si deja de tenerla. */
function entryBoost(p, prev) {
  if (!p || p.ability === prev) return;
  const sa = +p.boosts?.sa || 0;
  if (p.ability === "Special Order") p.boosts = { ...p.boosts, sa: Math.min(6, sa + 1) };
  else if (prev === "Special Order" && sa > 0) p.boosts = { ...p.boosts, sa: sa - 1 };
}
function calcExtra(side) {
  const p = cs[side];
  const boosts = ["at", "df", "sa", "sd", "sp"].map((k) => `<label>${SL[k]}<select data-boost="${k}" aria-label="${SL[k]} stage">${[6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6]
    .map((n) => `<option value="${n}"${n === (+p.boosts?.[k] || 0) ? " selected" : ""}>${n > 0 ? "+" + n : n === 0 ? "--" : n}</option>`).join("")}</select></label>`).join("");
  return `<div class="cx">
    <div class="boosts">${boosts}</div>
    <div class="r">
      <label class="inl">HP <input type="number" min="0" max="100" data-x="hpPercent" value="${p.hpPercent ?? 100}"> %</label>
      <select data-x="status" aria-label="Status">${STATUSES.map((s) => `<option${s === (p.status || "Healthy") ? " selected" : ""}>${s}</option>`).join("")}</select>
    </div>
    <label class="inl" data-abon hidden><input type="checkbox" data-x="abilityOn"><span></span></label>
    <label class="inl" data-lr title="Last Respects: 50 base power, +50 for each fainted ally">Last Respects <select data-x="fainted">${[0, 1, 2, 3]
      .map((n) => `<option value="${n}"${n === (+p.fainted || 0) ? " selected" : ""}>${n} fainted ${n === 1 ? "ally" : "allies"} (${50 * (n + 1)} BP)</option>`).join("")}</select></label>
    <div class="row"><button data-save>Save set to team</button></div>
  </div>`;
}
async function renderCalcCard(side) {
  const box = $(`#calc-${side} .cardbox`);
  if (!cs[side]) {
    box.innerHTML = `<div class="card empty muted"><div>
      <input data-pick list="dl-species" placeholder="Type any Pokémon…" autocomplete="off" aria-label="Pokémon">
      <div>…or load one from your team or the meta.</div></div></div>`;
    renderResults(); return;
  }
  await settle();
  const html = await cardHtml(cs[side], side, { extra: calcExtra(side) });
  keepFocus(box, () => { box.innerHTML = html; });
  refreshCard(box.firstElementChild, cs[side]);
}
function renderLoadSelects() {
  const meta = index.downloaded.map((n) => pikaToNcp(n)).filter(Boolean);
  const html = `<option value="">Load…</option><optgroup label="Team: ${esc(team().name)}">${members().map((p, i) => `<option value="team:${i}">${esc(p.forme)}</option>`).join("")}</optgroup>` +
    `<optgroup label="Meta (most used build)">${meta.map((f) => `<option value="meta:${esc(f)}">${esc(f)}</option>`).join("")}</optgroup>`;
  for (const side of ["a", "b"]) $(`#calc-${side} [data-load]`).innerHTML = html;
}
for (const side of ["a", "b"]) {
  const root = $(`#calc-${side}`);
  root.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.load !== undefined) {
      const v = t.value; t.value = "";
      if (v.startsWith("team:")) cs[side] = clean(members()[+v.slice(5)]);
      else if (v.startsWith("meta:")) cs[side] = await defaultSet(v.slice(5));
      else return;
      entryBoost(cs[side]); autoField(cs[side]); save(); await renderCalcCard(side); return scheduleCalc();
    }
    if (t.dataset.pick !== undefined) { // ficha vacia: escribir el nombre
      const f = resolveSpecies(t.value); if (!f) return;
      cs[side] = await defaultSet(f);
      entryBoost(cs[side]); autoField(cs[side]); save(); await renderCalcCard(side); return scheduleCalc();
    }
    const p = cs[side]; if (!p) return;
    if (t.dataset.sp) { if (t.value === "") t.value = 0; return; }
    if (t.dataset.boost) p.boosts = { ...p.boosts, [t.dataset.boost]: +t.value };
    else if (t.dataset.x === "hpPercent") { p.hpPercent = Math.max(0, Math.min(100, Math.round(+t.value) || 0)); t.value = p.hpPercent; }
    else if (t.dataset.x === "fainted") p.fainted = +t.value;
    else if (t.dataset.x === "abilityOn") p.abilityOn = t.checked;
    else if (t.dataset.x) p[t.dataset.x] = t.value;
    else {
      const prevAbility = p.ability;
      const r = await applyChange(p, t); if (!r) return;
      cs[side] = { ...r.p, boosts: p.boosts, status: p.status, hpPercent: p.hpPercent, fainted: p.fainted };
      const sa = cs[side].boosts?.sa;
      if (cs[side].ability !== prevAbility) { delete cs[side].abilityOn; entryBoost(cs[side], prevAbility); autoField(cs[side]); }
      if (r.full || cs[side].boosts?.sa !== sa) { save(); await renderCalcCard(side); return scheduleCalc(); }
      refreshCard(t.closest(".card"), cs[side]);
    }
    save(); scheduleCalc();
  });
  root.addEventListener("input", (e) => {
    if (!e.target.dataset.sp || !cs[side]) return;
    onSpInput(e.target, cs[side], e.target.closest(".card")); save(); scheduleCalc(250);
  });
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-save]"); if (!btn) return;
    const p = cs[side]; if (!p) return;
    const i = members().findIndex((m) => m.forme === p.forme || D.baseOf[m.forme] === D.baseOf[p.forme]);
    if (i >= 0) { if (!confirm(`Replace ${members()[i].forme} in "${team().name}" with this set?`)) return; members()[i] = clean(p); }
    else if (members().length < TEAM_SIZE) members().push(clean(p));
    else return alert("The team is full.");
    save(); renderTeam();
    announce(`Saved to ${team().name}`);
    btn.textContent = `Saved to ${team().name} ✓`; setTimeout(() => { btn.textContent = "Save set to team"; }, 1500); // el equipo esta en otra pestaña
  });
}
$("#calc-swap").addEventListener("click", async () => {
  [cs.a, cs.b] = [cs.b, cs.a]; [cs.field.a, cs.field.b] = [cs.field.b, cs.field.a];
  cs.sel.side = cs.sel.side === "a" ? "b" : "a";
  save(); renderSideFlags(); await Promise.all([renderCalcCard("a"), renderCalcCard("b")]); scheduleCalc();
});
function renderSideFlags() {
  const cb = (side, k, l, title) => `<td><input type="checkbox"${title ? ` title="${esc(title)}"` : ""} aria-label="${l}, ${side === "a" ? "left" : "right"} side" data-side="${side}" data-flag="${k}"${cs.field[side][k] ? " checked" : ""}></td>`;
  $("#sideflags").innerHTML = SIDE_FLAGS.map(([k, l, title]) => `<tr${title ? ` title="${esc(title)}"` : ""}>${cb("a", k, l, title)}<th scope="row">${l}</th>${cb("b", k, l, title)}</tr>`).join("");
}
$("#sideflags").addEventListener("change", (e) => {
  const t = e.target; if (!t.dataset.flag) return;
  cs.field[t.dataset.side][t.dataset.flag] = t.checked; save(); scheduleCalc();
});
for (const id of ["weather", "terrain"]) $("#" + id).addEventListener("change", (e) => { cs.field[id] = e.target.value; save(); scheduleCalc(); });

$("#fairy-aura").addEventListener("change", (e) => { cs.field.fairyAura = e.target.checked; save(); scheduleCalc(); });
/** Fairy Aura: marcada y fija si la tiene uno de los dos Pokemon; si no, lo que elija el usuario (p. ej. la tiene un aliado). */
function renderAura() {
  const own = [cs.a, cs.b].some((p) => p?.ability === "Fairy Aura"), box = $("#fairy-aura");
  box.checked = own || !!cs.field.fairyAura; box.disabled = own;
}

let calcTimer = null, last = null;
function scheduleCalc(delay = 30) { clearTimeout(calcTimer); calcTimer = setTimeout(runCalc, delay); }
function runCalc() {
  renderAura();
  if (!cs.a || !cs.b) { last = null; return renderResults(); }
  try {
    last = calc.calculateBoth(cs.a, cs.b, { weather: cs.field.weather, terrain: cs.field.terrain, fairyAura: cs.field.fairyAura, a: cs.field.a, b: cs.field.b });
    $("#calcms").textContent = `${last.ms} ms`;
  } catch (e) { last = { error: e.message }; }
  renderResults();
}
const pct = (t) => (t.match(/\(([^)]+)\)/) || [])[1] || "";
function renderResults() {
  for (const side of ["a", "b"]) {
    const box = $(`#res-${side}`);
    const other = side === "a" ? cs.b : cs.a;
    if (!cs[side] || !other || !last || last.error) { box.innerHTML = ""; continue; }
    const html = `<div class="muted">${esc(cs[side].forme)} attacking ${esc(other.forme)}</div>` + last[side].map((r, i) => r
      ? `<button class="mvres${cs.sel.side === side && cs.sel.i === i ? " on" : ""}" data-side="${side}" data-i="${i}" aria-pressed="${cs.sel.side === side && cs.sel.i === i}"><span>${esc(r.move)}</span><span>${esc(pct(r.damageText))}</span><small>${esc(r.koChanceText.replace(/ after .*/, ""))}</small></button>`
      : `<button class="mvres" disabled><span class="muted">—</span></button>`).join("");
    keepFocus(box, () => { box.innerHTML = html; }, ".mvres[data-i]");
  }
  const out = $("#calcout");
  if (last?.error) { out.textContent = "Error: " + last.error; return; }
  let r = last?.[cs.sel.side]?.[cs.sel.i];
  if (!r && last) { r = last.a?.find(Boolean) || last.b?.find(Boolean); }
  out.innerHTML = r ? `<b>${esc(r.text)}</b><div class="muted">Possible damage amounts: (${r.rolls.join(", ")})</div>` : '<span class="muted">Load two Pokémon to see damage.</span>';
  if (r && !$("#view-calc").hidden) announce(`${r.move}: ${pct(r.damageText)}, ${r.koChanceText}`);
}
for (const side of ["a", "b"]) $(`#res-${side}`).addEventListener("click", (e) => {
  const b = e.target.closest(".mvres[data-i]"); if (!b) return;
  cs.sel = { side: b.dataset.side, i: +b.dataset.i }; save(); renderResults();
});

// ---------- pestañas ----------
function showTab(name) {
  if (!["builder", "calc", "speed", "analysis"].includes(name)) name = "builder";
  for (const b of document.querySelectorAll("#tabs [data-tab]")) {
    b.classList.toggle("on", b.dataset.tab === name);
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    $(`#view-${b.dataset.tab}`).hidden = b.dataset.tab !== name;
  }
  store("ctb-tab", name);
  if (name === "speed" && speed) speed.show();
  if (name === "analysis" && analysis) analysis.show();
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); });

// ---------- arranque ----------
async function init() {
  $("#ver").textContent = `v ${document.querySelector('meta[name="ctb-version"]')?.content || "dev"}`;
  const idx = fetch("data/index.json", { cache: "no-cache" }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `No meta data (HTTP ${r.status})`);
    return j;
  });
  const abil = fetch("web/data/abilities.json?v=e1fe888").then((r) => r.json()).catch(() => ({}));
  try { calc = await createCalc(); } catch (e) { $("#calcstate").textContent = "calculator: " + e.message; return; }
  D = calc.data; ABIL = await abil;
  sets.moves = new Set(D.moves); sets.items = new Set([NO_ITEM, ...D.items]); sets.abilities = new Set(D.abilities);
  $("#calcstate").textContent = `calculator: ready · ${Object.keys(D.pokedex).length} Pokémon`;
  $("#dl-species").innerHTML = Object.keys(D.pokedex).sort().map((k) => `<option value="${esc(k)}">`).join("");
  $("#dl-items").innerHTML = [NO_ITEM, ...D.items].map((k) => `<option value="${esc(k)}">`).join("");
  try {
    index = await idx;
    $("#meta").textContent = `Pikalytics data ${index.data_date} (updated ${index.updated}) · ${index.format_id} · ${index.downloaded.length} with details`;
  } catch (e) { $("#ranking").innerHTML = `<span class="over">${esc(e.message)}</span>`; }
  renderRanking();
  await renderTeam();
  speed = createSpeedView({ $, esc, load, store, D: () => D, index: () => index, team, members, teams: () => state.teams,
    newSet: (f) => defaultSet(f), selectTeam: (id) => { state.active = id; save(); renderTeam(); }, fetchPika, pikaToNcp, resolveSpecies, abilitiesFor, announce, keepFocus,
    formeDefaults: (f) => calc.formeDefaults(f), onTeamChange: () => { save(); renderTeam(); } });
  analysis = createAnalysisView({ $, esc, D: () => D, team, members, teams: () => state.teams, types, spr, announce,
    index: () => index, pikaToNcp, newSet: (f) => defaultSet(f, { metaOnly: true }), calc: () => calc, autoWeather: AUTO_WEATHER, autoTerrain: AUTO_TERRAIN,
    selectTeam: (id) => { state.active = id; save(); renderTeam(); } });
  showTab(load("ctb-tab", "builder"));
  setTimeout(() => speed.preload(), 500); // datos del meta para Speed, en segundo plano
  if (!cs.a && members()[0]) cs.a = clean(members()[0]);
  if (!cs.b) { const n = index.downloaded.map(pikaToNcp).find((f) => f && f !== cs.a?.forme); if (n) cs.b = await defaultSet(n); }
  for (const p of [cs.a, cs.b]) if (p?.boosts?.sa === undefined) entryBoost(p); // recien puestas o guardadas sin niveles
  renderField();
  renderSideFlags();
  await Promise.all([renderCalcCard("a"), renderCalcCard("b")]);
  runCalc();
}
init();
window.__ctb = { get state() { return state; }, get cs() { return cs; }, get calc() { return calc; }, importText, exportText };
