// Pestaña de analisis.
// - Team defense: para cada tipo de ataque, cuantos Pokemon del equipo son debiles y cuantos lo resisten.
// - Matchups: cada rival del meta (con su set mas usado) contra el equipo, con el motor de daño de NCP: a quien hace OHKO o 2HKO
//   y quien del equipo es respuesta (ver answerWhy). Los ataques de dos turnos (Electro Shot, Solar Beam...) cuentan como de uno (decision de Pablo).
// Team defense usa la tabla de tipos de NCP; las habilidades siguen a immunityChecks() y a los modificadores de damage_MASTER.js.
import { moreButton, toggleMore } from "./ui.js?v=ddc349d";

const TYPES = ["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground", "Flying", "Psychic", "Bug",
  "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"];
// Solo habilidades que dependen del tipo del ataque (no Bulletproof, Soundproof, Multiscale...).
const ABILITY_MOD = {
  Levitate: { Ground: 0 }, Eelevate: { Ground: 0 }, "Earth Eater": { Ground: 0 },
  "Flash Fire": { Fire: 0 }, "Well-Baked Body": { Fire: 0 },
  "Water Absorb": { Water: 0 }, "Storm Drain": { Water: 0 }, "Dry Skin": { Water: 0, Fire: 1.25 },
  "Volt Absorb": { Electric: 0 }, "Lightning Rod": { Electric: 0 }, "Motor Drive": { Electric: 0 },
  "Sap Sipper": { Grass: 0 }, "Thick Fat": { Fire: 0.5, Ice: 0.5 }, Heatproof: { Fire: 0.5 }, "Water Bubble": { Fire: 0.5 },
  "Purifying Salt": { Ghost: 0.5 }, Fluffy: { Fire: 2 },
};

/** Multiplicador de un ataque de tipo `atk` contra un Pokemon con esos tipos y habilidad. */
export function effectiveness(chart, atk, defTypes, ability) {
  const m = [...new Set(defTypes)].reduce((a, t) => a * (chart[atk][t] ?? 1), 1);
  if (ability === "Wonder Guard" && m <= 1) return 0;
  return m * (ABILITY_MOD[ability]?.[atk] ?? 1);
}

const META_TOP = 50; // Pikalytics da ahora 48
// No se pueden usar dos turnos seguidos (o el usuario cae): solo cuentan si hacen OHKO.
const ONE_SHOT = new Set(["Fake Out", "First Impression", "Explosion", "Self-Destruct", "Misty Explosion", "Final Gambit"]);
/** Mejor ataque que hace OHKO o 2HKO con un 50 % o mas de probabilidad: {n: 1|2, move, min, max, text}, o null. */
export function bestKo(results) {
  let best = null;
  for (const r of results) {
    const m = r && r.koChanceText.match(/^(?:guaranteed|([\d.]+)% chance to) (2?)HKO|^(?:guaranteed|([\d.]+)% chance to) OHKO/);
    if (!m) continue;
    const ohko = /OHKO/.test(m[0]), pct = +(m[1] ?? m[3] ?? 100);
    const n = ohko ? (pct >= 50 ? 1 : 2) : m[2] && pct >= 50 ? 2 : 0; // si puede hacer OHKO, el 2HKO se da por hecho
    if (!n || (n === 2 && ONE_SHOT.has(r.move))) continue;
    if (!best || n < best.n || (n === best.n && r.max > best.max)) best = { n, move: r.move, min: r.min, max: r.max, then: r.then, text: r.koChanceText };
  }
  return best;
}
/** Por que `us` (su mejor ataque) es respuesta a un rival cuyo mejor ataque es `them`, o null si no lo es. Regla decidida con Pablo:
 *  le mata antes de que el rival le mate a el, es decir, necesita menos golpes, o los mismos siendo mas rapido (los empates no cuentan). */
export function answerWhy(us, them, [mine, theirs]) {
  const n = them?.n ?? 3, faster = mine > theirs;
  if (!us || us.n > n || (us.n === n && !faster)) return null;
  const ko = us.n === 1 ? "OHKOs it" : "2HKOs it";
  if (faster && (us.n === 1 || us.n === n)) return `Faster (${mine} vs. ${theirs}) and ${ko} first`;
  return `${us.n === 1 ? "Survives a hit" : "Takes its hits"} and ${ko}`;
}
const hits = (t) => t.ohko.length + t.hko2.length;
const worst = (a, b) => a.answers.length - b.answers.length || hits(b) - hits(a) || b.ohko.length - a.ohko.length || a.f.rank - b.f.rank;
// Orden de cada cabecera (empates: los peores primero).
const SORTS = {
  rank: (a, b) => a.f.rank - b.f.rank,
  ohko: (a, b) => b.ohko.length - a.ohko.length || b.hko2.length - a.hko2.length || worst(a, b),
  hko2: (a, b) => b.hko2.length - a.hko2.length || b.ohko.length - a.ohko.length || worst(a, b),
  answers: worst,
};
const COLS = [["rank", "#"], [null, "Pokémon"], ["ohko", "OHKOs"], ["hko2", "2HKOs"], ["answers", "Your answers"]];

export function createAnalysisView(ctx) {
  const { $, esc } = ctx;

  // ---------- rivales: el meta con su set mas usado ----------
  const foes = [];
  let foesP = null;
  const yieldUi = () => new Promise((r) => setTimeout(r)); // deja pintar entre calculos
  /** Carga los rivales una vez; van entrando en `foes` uno a uno. */
  const loadFoes = () => (foesP ||= (async () => {
    for (const r of (ctx.index().ranking || []).slice(0, META_TOP)) {
      const base = ctx.pikaToNcp(r.name); if (!base) continue;
      try {
        const set = await ctx.newSet(base);
        foes.push({ rank: r.rank, forme: set.forme, ability: set.ability, types: ctx.types(set.forme), set });
      } catch (e) { console.error(`Analysis: ${base}`, e); }
      await yieldUi();
    }
  })());
  const foeName = (f) => `<td>${f.rank}</td><th scope="row" title="${esc(`${f.types.join(" / ")} · ${f.ability} · ${f.set.item || "no item"}\n${f.set.moves.filter(Boolean).join(", ")}`)}"><span class="cov-n">${ctx.spr(f.forme, "spr-xs")}${moreButton(esc(f.forme))}</span></th>`;
  const sprites = (l) => `<span class="cov-by">${l.map((x) => `<span title="${esc(x.title)}">${ctx.spr(x.forme, "spr-xs", esc(x.forme))}</span>`).join(" ")}</span>`;
  const message = (id, text) => { $(`#${id}-sum`).textContent = ""; $("#" + id).innerHTML = `<tbody><tr><td class="muted">${text}</td></tr></tbody>`; };

  // ---------- emparejamientos ----------
  const snaps = new Map();
  const setKey = (p) => JSON.stringify([p.forme, p.nature, p.ability, p.item, p.moves, p.sps]);
  function snap(p) {
    const k = setKey(p);
    if (!snaps.has(k)) snaps.set(k, ctx.calc().snapshot({ forme: p.forme, nature: p.nature, ability: p.ability, item: p.item, moves: p.moves, sps: p.sps }));
    return snaps.get(k);
  }
  /** Clima y terreno que quedan en un 1 contra 1: si los dos los ponen, gana el mas lento (entra el ultimo). */
  function fieldFor(sa, sb) {
    const pick = (map) => { const a = map[sa.ability], b = map[sb.ability]; return (a && b ? (sa.rawStats.sp < sb.rawStats.sp ? a : b) : a || b) || ""; };
    return { weather: pick(ctx.autoWeather), terrain: pick(ctx.autoTerrain) };
  }
  function check(ms, f) {
    const sf = snap(f.set), ohko = [], hko2 = [], answers = [];
    for (const p of ms) {
      const sp = snap(p), r = ctx.calc().matchup(sp, sf, fieldFor(sp, sf));
      const them = bestKo(r.b), us = bestKo(r.a);
      const txt = (who, k) => `${who}: ${k.move} ${k.min} - ${k.max}%${k.then && k.n > 1 && k.then.max !== k.max ? `, then ${k.then.min} - ${k.then.max}%` : ""}\n${k.text}`;
      if (them) (them.n === 1 ? ohko : hko2).push({ forme: p.forme, title: txt(`vs. ${p.forme}`, them) });
      const why = answerWhy(us, them, r.speed);
      if (why) answers.push({ forme: p.forme, title: `${txt(p.forme, us)}\n${why}` });
    }
    return { f, ohko, hko2, answers };
  }
  let run = 0, doneKey = null, list = [], sort = "answers";
  const heads = () => `<thead><tr>${COLS.map(([k, l]) => (k ? `<th aria-sort="${k !== sort ? "none" : k === "rank" || k === "answers" ? "ascending" : "descending"}"><button data-sort="${k}">${l}</button></th>` : `<th>${l}</th>`)).join("")}</tr></thead>`;
  function row(t) {
    const tr = document.createElement("tr");
    tr.innerHTML = `${foeName(t.f)}<td>${sprites(t.ohko)}</td><td>${sprites(t.hko2)}</td><td>${t.answers.length ? sprites(t.answers) : '<span class="none">None</span>'}</td>`;
    return tr;
  }
  /** Lo mismo que sale al pasar el raton por la fila: el set del rival y el motivo de cada sprite. */
  function rowDetails(t) {
    const group = (label, l) => (l.length ? `<p><b>${label}</b></p><ul>${l.map((x) => `<li>${esc(x.title.replace(/\n/g, " · "))}</li>`).join("")}</ul>` : "");
    return `<p>${esc(`${t.f.types.join(" / ")} · ${t.f.ability} · ${t.f.set.item || "no item"} · ${t.f.set.moves.filter(Boolean).join(", ")}`)}</p>`
      + group("OHKOs", t.ohko) + group("2HKOs", t.hko2) + group("Your answers", t.answers);
  }
  $("#ana-mu").addEventListener("click", (e) => {
    const more = e.target.closest("[data-more]");
    if (more) { const t = list.find((x) => x.tr === more.closest("tr")); if (t) toggleMore(more, rowDetails(t)); return; }
    const b = e.target.closest("[data-sort]"); if (!b) return;
    sort = b.dataset.sort; list.sort(SORTS[sort]);
    $("#ana-mu thead").outerHTML = heads();
    const open = (t) => (t.tr.nextElementSibling?.matches(".more") ? [t.tr, t.tr.nextElementSibling] : [t.tr]); // la fila desplegada va con la suya
    $("#ana-mu tbody").append(...list.flatMap(open));
    $("#ana-mu").parentElement.scrollTop = 0;
    $(`#ana-mu [data-sort="${sort}"]`).focus({ preventScroll: true });
  });
  async function showMatchups(ms) {
    const key = ctx.team().id + ms.map(setKey).join();
    if (key === doneKey) return;
    const me = ++run;
    doneKey = null; list = [];
    $("#ana-mu").innerHTML = heads() + "<tbody></tbody>";
    const total = Math.min(META_TOP, (ctx.index().ranking || []).length);
    let finished = false; const loading = loadFoes().then(() => { finished = true; });
    for (let i = 0; ; i++) {
      while (i >= foes.length && !finished) await Promise.race([loading, new Promise((r) => setTimeout(r, 20))]);
      if (me !== run) return; // ha cambiado el equipo: sigue la ejecucion nueva
      if (i >= foes.length) break;
      $("#ana-mu-sum").textContent = `Checking ${i + 1} of ${total}…`;
      try {
        const t = check(ms, foes[i]);
        t.tr = row(t);
        list.push(t); list.sort(SORTS[sort]);
        const body = $("#ana-mu tbody");
        body.insertBefore(t.tr, list[list.indexOf(t) + 1]?.tr || null); // cada fila entra ya en su sitio
      } catch (e) { console.error(`Analysis: ${foes[i].forme}`, e); }
      await yieldUi();
      if (me !== run) return;
    }
    if (!foes.length) return message("ana-mu", "No meta data.");
    doneKey = key;
    $("#ana-mu-sum").textContent = `${list.filter((t) => !t.answers.length).length} of ${list.length} with no answer`;
    if (!$("#view-analysis").hidden) ctx.announce(`Meta matchups ready: ${$("#ana-mu-sum").textContent}`);
  }

  function show() {
    $("#ana-teamsel").innerHTML = ctx.teams().map((t) =>
      `<option value="${esc(t.id)}"${t.id === ctx.team().id ? " selected" : ""}>${esc(t.name)} (${t.members.length})</option>`).join("");
    const ms = ctx.members();
    if (!ms.length) { 
      run++; doneKey = null;
      $("#ana-types").innerHTML = '<tbody><tr><td class="muted">This team is empty. Add Pokémon in the Builder tab.</td></tr></tbody>';
      list = []; message("ana-mu", "This team is empty.");
      return;
    }
    const names = (l) => esc(l.map((x) => `${x.p.forme} ×${x.m}`).join("\n"));
    $("#ana-types").innerHTML = "<thead><tr><th>Attack type</th><th>Weak</th><th>Resist</th></tr></thead><tbody>" + TYPES.map((t) => {
      const hits = ms.map((p) => ({ p, m: effectiveness(ctx.D().typeChart, t, ctx.types(p.forme), p.ability) }));
      const weak = hits.filter((x) => x.m > 1), res = hits.filter((x) => x.m < 1); // inmune cuenta como resistencia
      return `<tr><th scope="row" class="type type-${t.toLowerCase()}">${moreButton(t)}</th>
        <td class="${weak.length > res.length ? "bad" : ""}" title="${names(weak)}">${weak.length}</td>
        <td class="${res.length > weak.length ? "good" : ""}" title="${names(res)}">${res.length}</td></tr>`;
    }).join("") + "</tbody>";
    showMatchups(ms.slice());
  }
  $("#ana-types").addEventListener("click", (e) => {
    const b = e.target.closest("[data-more]"); if (!b) return;
    const line = (td) => esc(td.title.replace(/\n/g, ", ")) || "none", [weak, res] = b.closest("tr").querySelectorAll("td");
    toggleMore(b, `<p><b>Weak:</b> ${line(weak)}</p><p><b>Resist:</b> ${line(res)}</p>`);
  });
  $("#ana-teamsel").addEventListener("change", (e) => { ctx.selectTeam(e.target.value); show(); });
  return { show };
}
