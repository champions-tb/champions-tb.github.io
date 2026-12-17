// Pestaña de velocidades: tu Pokemon (slider de SP de velocidad) contra las referencias de cada Pokemon
// (0 SP, 32 SP, 32+ con naturaleza y el set mas usado de Pikalytics, marcado con ★).
// La formula y los modificadores siguen a getFinalSpeed() de NCP (vendor/ncp-calc/script_res/damage_MASTER.js).
import { spriteImg } from "./sprites.js?v=ddc349d";
import { moreButton, settle, toggleMore } from "./ui.js?v=ddc349d";

const MAX_SP = 32;
const ABILITY_X2 = { Chlorophyll: "sun", "Swift Swim": "rain", "Sand Rush": "sand", "Slush Rush": "snow",
  "Surge Surfer": "Electric Terrain", Unburden: "item consumed" };
const NAT = { 11: "+Spe", 10: "Neutral", 9: "−Spe" };
const STAGES = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6];
const SCARF_MIN = 10; // % de uso de Choice Scarf a partir del cual se muestra la referencia con Scarf
const MEGA_MIN = 5;   // % de uso de una forma (Mega: su piedra; base: el resto) para contar como parte del meta
const STAR_MIN = 15;  // % de uso de una forma para marcar su set mas usado con ★

/** Estadistica de velocidad a nivel 50 con IVs 31. nat: 11 (+Spe), 10 (neutra) o 9 (−Spe). */
export function speedStat(base, sp, nat = 10) {
  return Math.floor((Math.floor((2 * base + 31) * 50 / 100) + 5 + sp) * nat / 10);
}
const pokeRound = (n) => (n % 1 > 0.5 ? Math.ceil(n) : Math.floor(n));
/** Velocidad final: cambios de nivel, luego Scarf / habilidad x2 / Tailwind (encadenados), luego paralisis. */
export function finalSpeed(stat, m = {}) {
  const st = +m.stage || 0;
  let s = st > 0 ? Math.floor(stat * (2 + st) / 2) : st < 0 ? Math.floor(stat * 2 / (2 - st)) : stat;
  let k = 1;
  if (m.scarf) k *= 1.5;
  if (m.ab2) k *= 2;
  if (m.tailwind) k *= 2;
  s = pokeRound(s * k);
  if (m.para) s = Math.floor(s / 2);
  return s;
}

export function createSpeedView(ctx) {
  const { $, esc } = ctx;
  const D = () => ctx.D();
  let st = ctx.load("ctb-speed", null) || {};
  st = { forme: null, sp: 0, nat: 10, stage: 0, scarf: false, tailwind: false, para: false, ab2: false,
    opp: { stage: 0, tailwind: false, para: false }, tr: false, scope: "meta", q: "", src: null, ...st };
  const save = () => ctx.store("ctb-speed", st);
  let meta = null, rowsCache = null, myAbX2 = null;

  const natMod = (n) => { const [p, m] = D().natures[n] || []; return p === m ? 10 : p === "sp" ? 11 : m === "sp" ? 9 : 10; };
  const isMega = (f) => /^Mega /.test(f);
  const pct = (x) => x?.ingame ?? x?.tournament ?? 0;

  // ---------- datos del meta (Pikalytics): set mas usado de cada Pokemon ----------
  let metaP = null;
  function loadMeta() { return (metaP ||= buildMeta()); }
  async function buildMeta() {
    const formes = new Set(), info = new Map(), rank = new Map();
    await Promise.all((ctx.index().ranking || []).map(async (r) => {
      const base = ctx.pikaToNcp(r.name); if (!base) return;
      rank.set(base, r.rank);
      const d = await ctx.fetchPika(r.name);
      if (!d) { formes.add(base); return; }
      const b = d.builds?.[0];
      let spe, nature, desc;
      if (b) {
        spe = +(String(b.stat_points || "").match(/(\d+)\s*Spe/) || [0, 0])[1]; nature = b.nature;
        desc = `Most used build: ${b.stat_points || "no SP"}, ${b.nature}`;
      } else if (d.spreads?.[0]) {
        spe = d.spreads[0].spread.spe ?? 0; nature = d.natures?.[0]?.name || "Hardy";
        desc = `Most common spread (${d.spreads[0].usage}%) with ${spe} Spe SP + most common nature ${nature} (${d.natures?.[0]?.usage ?? "?"}%)`;
      } else { formes.add(base); return; }
      // Reparto por forma: cada Mega lo que se usa su piedra; la forma base, el resto.
      const share = {};
      for (const m of D().formesOf(base).filter(isMega)) share[m] = pct(d.items?.find((i) => i.name === D().megaStone[m]));
      share[base] = Math.max(0, 100 - Object.values(share).reduce((a, b) => a + b, 0));
      const scarf = pct(d.items?.find((i) => i.name === "Choice Scarf"));
      for (const [f, u] of Object.entries(share)) {
        if (u < MEGA_MIN) continue;
        formes.add(f); rank.set(f, r.rank);
        if (u >= STAR_MIN) info.set(f, { spe, nature, nat: natMod(nature), scarf: isMega(f) ? 0 : scarf, share: Math.round(u),
          desc: `${desc}. ${isMega(f) ? "Mega Stone" : "Non-Mega"} usage ~${Math.round(u)}%.` });
      }
    }));
    return (meta = { formes, info, rank });
  }

  // ---------- filas: una por especie/forma; las formas de la misma especie con igual velocidad se agrupan ----------
  function allRows() {
    if (rowsCache) return rowsCache;
    const groups = new Map();
    for (const f of Object.keys(D().pokedex)) {
      const base = D().pokedex[f].bs.sp;
      const root = isMega(f) ? f : f.split("-")[0];
      const key = `${root}|${base}`;
      if (!groups.has(key)) groups.set(key, { names: [], base });
      groups.get(key).names.push(f);
    }
    rowsCache = [...groups.values()].map((g) => {
      g.names.sort((a, b) => a.length - b.length || a.localeCompare(b));
      return { ...g, forme: g.names[0], fam: new Set(g.names.map((n) => D().baseOf[n] || n)) };
    });
    return rowsCache;
  }
  function visibleRows() {
    const q = st.q.trim().toLowerCase();
    return allRows().filter((r) => (st.scope === "all" || r.names.some((n) => meta.formes.has(n)))
      && (!q || r.names.some((n) => n.toLowerCase().includes(q))));
  }
  const starOf = (r) => { const n = r.names.find((x) => meta.info.has(x)); return n ? { n, ...meta.info.get(n) } : null; };
  /** Referencias de una fila: [{col, v}], ya con los modificadores del rival. */
  function refs(r) {
    const o = st.opp, out = [];
    if (st.tr) out.push({ col: "0−", v: finalSpeed(speedStat(r.base, 0, 9), o) });
    out.push({ col: "0", v: finalSpeed(speedStat(r.base, 0), o) }, { col: "32", v: finalSpeed(speedStat(r.base, MAX_SP), o) },
      { col: "32+", v: finalSpeed(speedStat(r.base, MAX_SP, 11), o) });
    const s = starOf(r);
    if (s) {
      const raw = speedStat(r.base, s.spe, s.nat);
      out.push({ col: "★", v: finalSpeed(raw, o), star: s });
      if (s.scarf >= SCARF_MIN) out.push({ col: "★ Scarf", v: finalSpeed(raw, { ...o, scarf: true }), star: s, scarf: true });
    }
    return out;
  }

  // ---------- tu Pokemon ----------
  const myBase = () => D().pokedex[st.forme]?.bs.sp ?? 0;
  const myMods = () => ({ stage: st.stage, scarf: st.scarf, tailwind: st.tailwind, para: st.para, ab2: st.ab2 && myAbX2 });
  const mine = (sp = st.sp, nat = st.nat) => finalSpeed(speedStat(myBase(), sp, nat), myMods());
  // Quien mueve antes contra un valor v: con Trick Room, el mas lento.
  const beats = (me, v) => (st.tr ? me < v : me > v);

  /** Que hace falta para mover antes que v. */
  function reach(v) {
    if (!st.tr) {
      for (let sp = st.sp; sp <= MAX_SP; sp++) if (beats(mine(sp), v)) return `+${sp - st.sp} SP`;
      if (st.nat < 11) for (let sp = 0; sp <= MAX_SP; sp++) if (beats(mine(sp, 11), v)) return `+Spe nature, ${sp} SP`;
    } else {
      for (let sp = st.sp; sp >= 0; sp--) if (beats(mine(sp), v)) return `−${st.sp - sp} SP`;
      if (st.nat > 9) for (let sp = MAX_SP; sp >= 0; sp--) if (beats(mine(sp, 9), v)) return `−Spe nature, ${sp} SP`;
    }
    return "out of reach";
  }
  /** Cuantos SP te sobran (o podrias anadir con Trick Room) y seguir moviendo antes que v. */
  function spare(v) {
    let sp = st.sp;
    if (!st.tr) { while (sp > 0 && beats(mine(sp - 1), v)) sp--; return st.sp - sp; }
    while (sp < MAX_SP && beats(mine(sp + 1), v)) sp++;
    return sp - st.sp;
  }

  function natureFor(old, mod, forme) { // naturaleza parecida a old con el efecto mod en velocidad
    if (natMod(old) === mod) return old;
    const [op, om] = D().natures[old] || [];
    const bs = D().pokedex[forme].bs, hi = bs.at >= bs.sa ? "at" : "sa", lo = hi === "at" ? "sa" : "at";
    let plus, minus;
    if (mod === 11) { plus = "sp"; minus = om && om !== "sp" && om !== op ? om : lo; }
    else if (mod === 9) { minus = "sp"; plus = op && op !== "sp" && op !== om ? op : hi; }
    else { plus = op && op !== "sp" ? op : hi; minus = om && om !== "sp" && om !== plus ? om : plus === lo ? hi : lo; }
    return Object.keys(D().natures).find((n) => D().natures[n][0] === plus && D().natures[n][1] === minus) || old;
  }
  const srcMember = () => {
    const s = st.src, t = ctx.team();
    if (!s || s.team !== t.id) return null;
    const p = t.members[s.i];
    return p && (D().baseOf[p.forme] || p.forme) === (D().baseOf[st.forme] || st.forme) ? p : null;
  };

  function loadMember(i) {
    const p = ctx.members()[i]; if (!p) return;
    Object.assign(st, { forme: p.forme, sp: +p.sps?.sp || 0, nat: natMod(p.nature), scarf: p.item === "Choice Scarf",
      ab2: false, stage: 0, para: false, src: { team: ctx.team().id, i } });
  }
  function loadForme(f) {
    // Si esa especie esta en el equipo activo, enlazar con ese miembro (para poder guardar en el).
    const i = ctx.members().findIndex((p) => (D().baseOf[p.forme] || p.forme) === (D().baseOf[f] || f));
    if (i >= 0) { loadMember(i); st.forme = f; return; }
    const s = meta?.info.get(f);
    Object.assign(st, { forme: f, sp: s ? s.spe : MAX_SP, nat: s ? s.nat : 10, scarf: false, ab2: false, stage: 0, para: false, src: null });
  }

  // ---------- pintado ----------
  function renderTeam() {
    const ms = ctx.members(), cur = srcMember();
    $("#spd-teamsel").innerHTML = ctx.teams().map((t) => `<option value="${esc(t.id)}"${t.id === ctx.team().id ? " selected" : ""}>${esc(t.name)} (${t.members.length})</option>`).join("");
    const html = ms.map((p, i) => `<button class="chip${cur && st.src.i === i ? " on" : ""}" data-i="${i}" aria-pressed="${!!cur && st.src.i === i}" title="${esc(p.forme)}">${spriteImg(p.forme, D().baseOf, "spr-s")}<span>${esc(p.forme)}</span></button>`).join("")
      || '<span class="muted">The active team is empty.</span>';
    ctx.keepFocus($("#spd-team"), () => { $("#spd-team").innerHTML = html; }, "[data-i]");
  }
  async function renderMe() {
    const box = $("#spd-me");
    if (!st.forme || !D().pokedex[st.forme]) { box.innerHTML = '<p class="muted">Pick a team member or type any Pokémon.</p>'; myAbX2 = null; return; }
    await settle();
    const abs = await ctx.abilitiesFor(st.forme);
    myAbX2 = abs.find((a) => ABILITY_X2[a]) || null;
    const formes = D().formesOf(st.forme), p = srcMember();
    const html = `
      <div class="spd-head">${spriteImg(st.forme, D().baseOf, "spr-l")}
        <div><b>${esc(st.forme)}</b> <span class="muted">base ${myBase()}</span>
          ${formes.length > 1 ? `<div><select id="spd-forme" aria-label="Forme">${formes.map((f) => `<option${f === st.forme ? " selected" : ""}>${esc(f)}</option>`).join("")}</select></div>` : ""}
          ${p ? `<div class="muted">From team: ${esc(p.nature)}, ${+p.sps?.sp || 0} Spe SP</div>` : ""}
        </div>
        <div class="spd-big"><b id="spd-final"></b><small id="spd-raw" class="muted"></small></div>
      </div>
      <div class="spd-slider">
        <input type="range" id="spd-sp" aria-label="Speed stat points" min="0" max="${MAX_SP}" value="${st.sp}">
        <input type="number" id="spd-spn" aria-label="Speed stat points" min="0" max="${MAX_SP}" value="${st.sp}"><span class="muted">SP</span>
      </div>
      <div class="spd-opts">
        <label>Nature <select id="spd-nat">${[11, 10, 9].map((n) => `<option value="${n}"${n === st.nat ? " selected" : ""}>${NAT[n]}</option>`).join("")}</select></label>
        <label>Stage <select data-m="stage">${STAGES.map((n) => `<option value="${n}"${n === st.stage ? " selected" : ""}>${n > 0 ? "+" + n : n || "--"}</option>`).join("")}</select></label>
      </div>
      <div class="flags">
        <label><input type="checkbox" data-m="tailwind"${st.tailwind ? " checked" : ""}> Tailwind</label>
        <label><input type="checkbox" data-m="scarf"${st.scarf ? " checked" : ""}> Choice Scarf</label>
        <label><input type="checkbox" data-m="para"${st.para ? " checked" : ""}> Paralyzed</label>
        ${myAbX2 ? `<label title="Doubles Speed (${ABILITY_X2[myAbX2]})"><input type="checkbox" data-m="ab2"${st.ab2 ? " checked" : ""}> ${esc(myAbX2)} ×2</label>` : ""}
      </div>
      <div class="row"><button id="spd-apply">${p ? "Save Spe SP and nature to team" : "Add to team with this Speed"}</button><span id="spd-saved" class="muted"></span></div>`;
    ctx.keepFocus(box, () => { box.innerHTML = html; }, "#spd-sp");
  }
  function renderTable() {
    const rows = visibleRows().sort((a, b) => (st.tr ? a.base - b.base : b.base - a.base) || a.forme.localeCompare(b.forme));
    const cols = [...(st.tr ? ["0−"] : []), "0", "32", "32+"];
    $("#spd-count").textContent = `${rows.length} rows`;
    $("#spd-table").innerHTML = `<thead><tr><th><span class="sr">Sprite</span></th><th>Pokémon</th><th>Base</th>${cols.map((c) => `<th>${c === "0−" ? "0 −Spe" : c === "32+" ? "32 +Spe" : c + " SP"}</th>`).join("")}<th title="Most used set (Pikalytics)">★ Meta</th></tr></thead><tbody>` +
      rows.map((r) => {
        const rf = refs(r), cell = (c) => { const x = rf.find((y) => y.col === c); return `<td data-v="${x.v}">${x.v}</td>`; };
        const s = rf.find((x) => x.col === "★"), sc = rf.find((x) => x.col === "★ Scarf");
        const rk = r.names.map((n) => meta.rank.get(n)).find(Boolean);
        return `<tr data-fam="${esc([...r.fam].join("|"))}">
          <td>${spriteImg(r.forme, D().baseOf, "spr-s")}</td>
          <th scope="row">${s || r.names.length > 1 ? moreButton(`<span class="nm">${esc(r.forme)}</span>`) : `<span class="nm">${esc(r.forme)}</span>`}${r.names.length > 1 ? ` <span class="muted" title="${esc(r.names.join(", "))}">+${r.names.length - 1}</span>` : ""}${rk ? ` <span class="rk-n" title="Pikalytics usage rank">#${rk}</span>` : ""}</th>
          <td class="muted">${r.base}</td>${cols.map(cell).join("")}
          ${s ? `<td data-v="${s.v}" class="star" title="${esc(s.star.desc)}">★ ${s.v}${sc ? `<small data-v="${sc.v}" title="Choice Scarf ${sc.star.scarf}%"> Scarf ${sc.v}</small>` : ""}</td>` : "<td></td>"}
        </tr>`;
      }).join("") + "</tbody>";
    colorTable();
  }
  $("#spd-table").addEventListener("click", (e) => {
    const b = e.target.closest("[data-more]"); if (!b) return;
    const name = b.textContent, r = allRows().find((x) => x.forme === name), s = starOf(r);
    toggleMore(b, [r.names.length > 1 && `Same Speed: ${esc(r.names.join(", "))}`, s && `★ ${esc(s.desc)}`, s?.scarf >= SCARF_MIN && `Choice Scarf usage: ${s.scarf}%`]
      .filter(Boolean).map((x) => `<p>${x}</p>`).join(""));
  });
  function colorTable() {
    const me = st.forme ? mine() : null;
    const myFam = st.forme ? D().baseOf[st.forme] || st.forme : null;
    $("#spd-table").querySelectorAll("[data-v]").forEach((td) => {
      const v = +td.dataset.v;
      td.classList.toggle("ahead", me !== null && beats(v, me) && v !== me);
      td.classList.toggle("tie", me !== null && v === me);
      td.classList.toggle("behind", me !== null && beats(me, v));
    });
    $("#spd-table").querySelectorAll("tr[data-fam]").forEach((tr) => tr.classList.toggle("mine", !!myFam && tr.dataset.fam.split("|").includes(myFam)));
  }
  function renderOutputs() {
    if (!st.forme || !D().pokedex[st.forme]) { $("#spd-near").innerHTML = ""; colorTable(); return; }
    const me = mine();
    $("#spd-final").textContent = me;
    const raw = speedStat(myBase(), st.sp, st.nat);
    $("#spd-raw").textContent = raw !== me ? `stat ${raw}` : "Speed";
    // Referencias visibles, juntando las del mismo Pokemon con el mismo valor ("32 / ★")
    const map = new Map();
    for (const r of visibleRows()) for (const x of refs(r)) {
      const k = `${r.forme}|${x.v}`;
      if (map.has(k)) map.get(k).cols.push(x.col); else map.set(k, { forme: r.forme, v: x.v, cols: [x.col] });
    }
    const all = [...map.values()];
    const ahead = all.filter((x) => x.v !== me && beats(x.v, me)).sort((a, b) => Math.abs(a.v - me) - Math.abs(b.v - me));
    const behind = all.filter((x) => beats(me, x.v)).sort((a, b) => Math.abs(a.v - me) - Math.abs(b.v - me));
    const ties = all.filter((x) => x.v === me);
    const stars = all.filter((x) => x.cols.includes("★"));
    const li = (x, extra) => `<li>${spriteImg(x.forme, D().baseOf, "spr-xs")}<span class="nm">${esc(x.forme)}</span><span class="muted">${x.cols.join(" / ")}</span><b>${x.v}</b><span class="need">${extra}</span></li>`;
    $("#spd-near").innerHTML = `
      <p class="muted">${st.tr ? "Trick Room: the slower Pokémon moves first. " : ""}You move first against <b>${behind.length}</b> of ${all.length} benchmarks
        ${stars.length ? `and <b>${stars.filter((x) => beats(me, x.v)).length}</b> of ${stars.length} ★ meta sets` : ""}.</p>
      <div class="dl">Move before you · what you need</div>
      <ul class="near">${ahead.slice(0, 8).map((x) => li(x, reach(x.v))).join("") || '<li class="muted">Nobody.</li>'}</ul>
      ${ties.length ? `<div class="dl">Speed ties (50/50)</div><ul class="near">${ties.map((x) => li(x, reach(x.v))).join("")}</ul>` : ""}
      <div class="dl">You move first · spare SP</div>
      <ul class="near">${behind.slice(0, 8).map((x) => { const s = spare(x.v); return li(x, s ? `${st.tr ? "+" : "−"}${s} SP ok` : "exact"); }).join("") || '<li class="muted">Nobody.</li>'}</ul>`;
    colorTable();
    if (!$("#view-speed").hidden) ctx.announce(`Speed ${me}. You move first against ${behind.length} of ${all.length} benchmarks. ${visibleRows().length} rows.`);
  }
  async function renderAll() {
    await loadMeta();
    if (!st.forme) { const p = ctx.members()[0]; if (p) loadMember(0); }
    $("#spd-scope").value = st.scope; $("#spd-q").value = st.q;
    $("#spd-tr").checked = st.tr;
    $("#spd-cb").checked = !!st.cb; $("#spd-main").classList.toggle("cb", !!st.cb);
    for (const el of document.querySelectorAll("#spd-opp [data-o]")) {
      const k = el.dataset.o; if (el.type === "checkbox") el.checked = !!st.opp[k]; else el.value = String(st.opp[k] || 0);
    }
    renderTeam(); await renderMe(); renderTable(); renderOutputs();
  }

  // ---------- eventos ----------
  $("#spd-team").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-i]"); if (!b) return;
    loadMember(+b.dataset.i); save(); renderTeam(); await renderMe(); renderOutputs();
  });
  $("#spd-teamsel").addEventListener("change", async (e) => {
    ctx.selectTeam(e.target.value);
    if (ctx.members()[0]) loadMember(0);
    save(); renderTeam(); await renderMe(); renderOutputs();
  });
  $("#spd-pick").addEventListener("change", async (e) => {
    const f = ctx.resolveSpecies(e.target.value); e.target.value = "";
    if (!f) return;
    loadForme(f); save(); renderTeam(); await renderMe(); renderOutputs();
  });
  const setSp = (v) => {
    st.sp = Math.max(0, Math.min(MAX_SP, Math.round(+v) || 0));
    $("#spd-sp").value = st.sp; if (document.activeElement !== $("#spd-spn") || $("#spd-spn").value !== "") $("#spd-spn").value = st.sp;
    save(); renderOutputs();
  };
  $("#spd-me").addEventListener("input", (e) => {
    if (e.target.id === "spd-sp" || (e.target.id === "spd-spn" && e.target.value !== "")) setSp(e.target.value);
  });
  $("#spd-me").addEventListener("change", async (e) => {
    const t = e.target;
    if (t.id === "spd-spn") return setSp(t.value);
    if (t.id === "spd-forme") { st.forme = t.value; save(); await renderMe(); return renderOutputs(); }
    if (t.id === "spd-nat") st.nat = +t.value;
    else if (t.dataset.m === "stage") st.stage = +t.value;
    else if (t.dataset.m) st[t.dataset.m] = t.checked;
    save(); renderOutputs();
  });
  $("#spd-me").addEventListener("click", async (e) => {
    if (e.target.id !== "spd-apply") return;
    let p = srcMember();
    if (!p) {
      if (ctx.members().length >= 6) { $("#spd-saved").textContent = "The team is full."; ctx.announce("The team is full."); return; }
      p = await ctx.newSet(st.forme);
      ctx.members().push(p);
      st.src = { team: ctx.team().id, i: ctx.members().length - 1 };
      save(); renderTeam();
    }
    p.sps = { ...p.sps, sp: st.sp };
    p.nature = natureFor(p.nature, st.nat, p.forme);
    ctx.onTeamChange();
    renderMe().then(() => { renderOutputs(); $("#spd-saved").textContent = `Saved (${p.nature}, ${st.sp} Spe SP).`; ctx.announce($("#spd-saved").textContent); });
  });
  $("#spd-opp").addEventListener("change", (e) => {
    const t = e.target, k = t.dataset.o; if (!k) return;
    st.opp[k] = t.type === "checkbox" ? t.checked : +t.value;
    save(); renderTable(); renderOutputs();
  });
  $("#spd-tr").addEventListener("change", (e) => { st.tr = e.target.checked; save(); renderTable(); renderOutputs(); });
  $("#spd-cb").addEventListener("change", (e) => { st.cb = e.target.checked; save(); $("#spd-main").classList.toggle("cb", st.cb); });
  $("#spd-scope").addEventListener("change", (e) => { st.scope = e.target.value; save(); renderTable(); renderOutputs(); });
  $("#spd-q").addEventListener("input", (e) => { st.q = e.target.value; save(); renderTable(); renderOutputs(); });

  return { show: renderAll, preload: loadMeta, speedStat, finalSpeed };
}
