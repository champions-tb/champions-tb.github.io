// Maneja la calculadora NCP (vendor/ncp-calc) cargada en un iframe oculto del mismo origen.
// Tambien expone sus datos (pokedex, movimientos, objetos, habilidades, tabla de tipos).
// Los nombres de Pokemon son los de NCP: "Dragonite", "Mega Dragonite", "Rotom-Wash".

const STATS = ["hp", "at", "df", "sa", "sd", "sp"];
const strip = (s) => String(s).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

export function createCalc(src = "vendor/ncp-calc/index.html") {
  return new Promise((resolve, reject) => {
    const fr = document.createElement("iframe");
    fr.style.cssText = "position:absolute;width:1200px;height:800px;left:-9999px;top:0;visibility:hidden";
    fr.src = src;
    fr.onerror = () => reject(new Error("Could not load the calculator"));
    fr.onload = () => {
      const w = fr.contentWindow;
      const t0 = Date.now();
      const wait = () => {
        if (w.$ && w.gen === 10 && w.pokedex && w.$("#p1 .set-selector").length) return setTimeout(() => resolve(api(w)), 300);
        if (Date.now() - t0 > 20000) return reject(new Error("The calculator did not start in Champions format"));
        setTimeout(wait, 100);
      };
      wait();
    };
    document.body.appendChild(fr);
  });
}

function api(w) {
  const $ = w.$;
  const pokedex = JSON.parse(JSON.stringify(w.pokedex));
  const baseOf = {};
  for (const [k, v] of Object.entries(pokedex)) {
    if (!baseOf[k]) baseOf[k] = k;
    for (const f of v.formes || []) baseOf[f] = k;
  }
  const formesOf = (name) => pokedex[baseOf[name]]?.formes || [name];
  // NCP no pone la Mega Stone al cambiar de forma: se deduce por el nombre (prefijo comun mas largo con la especie).
  // "Dragoninite" -> Mega Dragonite, "Raichunite Y" -> Mega Raichu Y, "Latiasite" -> Mega Latias.
  const megaStone = {};
  const lcp = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const stones = w.items.map((s) => [s, s.match(/^(.+?)ite(?: ([XYZ]))?$/)]).filter(([, m]) => m);
  for (const f of Object.keys(pokedex)) {
    const m = f.match(/^Mega (.+?)(?: ([XYZ]))?$/);
    if (!m) continue;
    const sp = (baseOf[f] || m[1]).toLowerCase().replace(/[^a-z]/g, "");
    let best = null, score = 3;
    for (const [s, sm] of stones) {
      if ((sm[2] || "") !== (m[2] || "")) continue;
      const n = lcp(sm[1].toLowerCase(), sp);
      if (n > score) { score = n; best = s; }
    }
    if (best) megaStone[f] = best;
  }

  function selectSpecies(root, forme) {
    const base = baseOf[forme];
    if (!base) throw new Error(`Unknown Pokémon: ${forme}`);
    root.find("input.set-selector").val(`${base} (Blank Set)`).trigger("change");
    const sel = root.find("select.forme");
    if (sel.find("option").toArray().some((o) => o.value === forme)) sel.val(forme).trigger("change");
    else if (forme !== base) throw new Error(`The calculator has no forme ${forme}`);
  }

  // Mientras rellenamos campos, la calculadora no debe recalcular en cada cambio (lento y con estados a medias).
  function quiet(fn) {
    w.calcQueue++;
    try { return fn(); } finally { w.calcQueue--; }
  }
  // Copia de ABILITY_TOGGLE_ON / _OFF de ap_calc.js (gen >= 9), sin Intimidate. null = la habilidad no tiene casilla.
  const TOGGLE_ON = ["Slow Start", "Protean", "Libero", "Intrepid Sword", "Dauntless Shield", "Supersweet Syrup"];
  const TOGGLE_OFF = ["Flash Fire", "Plus", "Minus", "Trace", "Stakeout", "Sand Spit", "Battle Bond", "Electromorphosis", "Wind Power", "Seed Sower"];
  const toggleDefault = (ab) => (TOGGLE_ON.includes(ab) ? true : TOGGLE_OFF.includes(ab) ? false : null);
  const okMove = (m) => m && m in w.moves ? m : "(No Move)";
  const okItem = (i) => (i && w.items.includes(i) ? i : "");
  function setSide(side, p) {
    const root = $(side);
    selectSpecies(root, p.forme);
    const sps = p.sps || {};
    for (const s of STATS) root.find(`.${s} .sps`).val(sps[s] ?? 0).trigger("input").trigger("change");
    if (p.nature) root.find("select.nature").val(p.nature).trigger("change");
    if (p.ability) root.find("select.ability").val(p.ability).trigger("change");
    // Casilla "activa" de NCP (Flash Fire, Slow Start...): NCP la pone por defecto al elegir la habilidad; aqui manda abilityOn.
    // Intimidate (que NCP marca) baja el ataque del rival sin que se vea en sus niveles: siempre apagada, se pone el -1 a mano.
    if (p.ability === "Intimidate") root.find(".abilityToggle").prop("checked", false);
    else if (toggleDefault(p.ability) !== null) root.find(".abilityToggle").prop("checked", p.abilityOn ?? toggleDefault(p.ability));
    root.find("select.item").val(okItem(p.item)).trigger("change");
    const slots = root.find("select.move-selector");
    for (let i = 0; i < 4; i++) {
      const mv = (p.moves || [])[i];
      slots.eq(i).val(okMove(mv)).trigger("change");
      // Al elegir el movimiento NCP pone este contador a 0: se rellena despues.
      if (mv === "Last Respects") slots.eq(i).siblings(".move-linearAddedBP").val(String(p.fainted || 0));
    }
    const crits = root.find(".move-crit");
    for (let i = 0; i < 4; i++) crits.eq(i).prop("checked", !!(p.crit || [])[i]);
    // Special Order (Mega Tatsugiri): NCP suma siempre +1 SpA sin enseñarlo. Aqui p.boosts.sa es el nivel total (la app pone el +1
    // al entrar en la calculadora; sin boosts, como en Analysis, vale +1), asi que a NCP se le pasa uno menos.
    const so = p.ability === "Special Order";
    for (const s of ["at", "df", "sa", "sd", "sp"]) {
      const n = so && s === "sa" ? Math.max(-6, ((p.boosts || {}).sa ?? 1) - 1) : (p.boosts || {})[s] || 0;
      root.find(`.${s} .boost`).val(String(n)).trigger("change");
    }
    root.find(".status").val(p.status || "Healthy").trigger("change");
    root.find(".percent-hp").val(p.hpPercent ?? 100).trigger("change").trigger("keyup");
  }
  const SIDE_FLAGS = { helpingHand: "helpingHand", reflect: "reflect", lightScreen: "lightScreen", auroraVeil: "auroraVeil",
    friendGuard: "friendGuard", powerSpot: "powerSpot", battery: "battery", tailwind: "tailwind" };
  function setField(field) {
    $(`input[name=weather][value="${field.weather ?? ""}"]`).prop("checked", true).trigger("change");
    $(`input[name=terrain][value="${field.terrain ?? ""}"]`).prop("checked", true).trigger("change");
    for (const [side, suf] of [["a", "L"], ["b", "R"]]) {
      for (const [k, id] of Object.entries(SIDE_FLAGS)) $(`#${id}${suf}`).prop("checked", !!field[side]?.[k]);
    }
    // En NCP "Single Target" va en el defensor ("solo este recibe los ataques en area del otro").
    // En la app es del atacante: los ataques en area de ese lado dan a un objetivo.
    $("#singleTargetR").prop("checked", !!field.a?.singleTarget);
    $("#singleTargetL").prop("checked", !!field.b?.singleTarget);
    // Fairy Aura afecta a todos: la puede tener un Pokemon que no es ninguno de los dos (matchup pone la suya despues).
    $("#fairy-aura").prop("checked", !!field.fairyAura || ["#p1", "#p2"].some((s) => $(`${s} select.ability`).val() === "Fairy Aura"));
  }
  const readSide = (i, moves) => [0, 1, 2, 3].map((j) => {
    const r = w.damageResults[i][j];
    if (!moves[j] || !r) return null;
    return { move: moves[j], text: `${strip(r.description)}: ${r.damageText} -- ${strip(r.koChanceText)}`,
      damageText: r.damageText, koChanceText: strip(r.koChanceText), rolls: Array.from(r.damage || []) };
  });

  // ---------- via rapida para muchos cruces (pestaña Analysis) ----------
  // Rellenar el formulario cuesta ~50 ms por lado; aqui se lee cada Pokemon una vez y se llama directamente al motor de NCP.
  const FIELD_ABILITY = { "fairy-aura": "Fairy Aura", "dark-aura": "Dark Aura", "aura-break": "Aura Break", "tablets-of-ruin": "Tablets of Ruin",
    "vessel-of-ruin": "Vessel of Ruin", "sword-of-ruin": "Sword of Ruin", "beads-of-ruin": "Beads of Ruin", neutralizingGas: "Neutralizing Gas" };
  const copy = (p) => Object.assign(JSON.parse(JSON.stringify(p)), { hasType: p.hasType }); // el motor modifica lo que recibe
  function snapshot(p) { return quiet(() => { setSide("#p1", p); return new w.Pokemon($("#p1")); }); }
  // NCP repite el primer golpe en todos los turnos, pero Multiscale y las bayas que reducen daño solo valen para el primero.
  const FULL_HP = ["Multiscale", "Shadow Shield"];
  /** Daño de `att` desde el segundo golpe: el rival ya no esta al maximo de PS ni tiene la baya. null si nada de eso le afecta. */
  function nextHits(i, att, def) {
    const full = FULL_HP.includes(def.ability) && def.curHP === def.maxHP, berry = w.getBerryResistType(def.item);
    if (!full && !berry) return null;
    const run = (item) => {
      const x = copy(att), y = copy(def);
      if (full) y.curHP = y.maxHP - 1;
      y.item = item;
      const res = i ? w.calculateAllMoves(y, x, new w.Field())[1] : w.calculateAllMoves(x, y, new w.Field())[0];
      return (j) => ({ damage: res[j].damage, move: x.moves[j] });
    };
    const eaten = berry && run(""), kept = full && run(def.item);
    return (j, mv) => (berry && berry === mv.type ? eaten(j) : kept ? kept(j) : null);
  }
  /** Ejecuta `text` (getKOChanceText de NCP) haciendo que sume los golpes siguientes con el daño de `nx` en vez del primero. */
  function withNextHits(nx, def, text) {
    const orig = w.verifyKOChance;
    w.verifyKOChance = (d, hp, eot, n, maxHP, tox, heal, threshold, ...rest) =>
      orig(w.damageArrToDict(nx.damage, nx.move.hits, def.curHP, heal, threshold), hp, eot, n, maxHP, tox, heal, threshold, ...rest);
    try { return text(); } finally { w.verifyKOChance = orig; }
  }
  function matchup(sa, sb, field = {}) {
    const a = copy(sa), b = copy(sb);
    const boxes = Object.entries(FIELD_ABILITY).map(([id, ab]) => { const el = $("#" + id); return [el, el.prop("checked"), a.ability === ab || b.ability === ab]; });
    try {
      quiet(() => setField(field));
      for (const [el, , on] of boxes) el.prop("checked", on);
      const f = new w.Field(), res = w.calculateAllMoves(a, b, f);
      const side = (i, att, def, next) => att.moves.map((mv, j) => {
        if (!mv.bp || mv.category === "Status" || mv.isOHKO) return null;
        const dmg = res[i][j].damage, pc = (x) => Math.floor(x * 1000 / def.maxHP) / 10;
        const range = (d, m) => { const [lo, hi] = w.calcMinMaxDamage(d, m.hits); return { min: pc(lo), max: pc(hi) }; };
        const text = () => strip(w.getKOChanceText(dmg, mv, def, f.getSide(1 - i), att.ability === "Bad Dreams", att.item === ""));
        const nx = next?.(j, mv); // {damage, move} desde el segundo golpe, si no es igual que el primero
        return { move: mv.name, ...range(dmg, mv), koChanceText: nx ? withNextHits(nx, def, text) : text(), then: nx ? range(nx.damage, nx.move) : null };
      });
      return { a: side(0, a, b, nextHits(0, sa, sb)), b: side(1, b, a, nextHits(1, sb, sa)), speed: [a.stats.sp, b.stats.sp] }; // velocidad final (Scarf, clima...)
    } finally { for (const [el, was] of boxes) el.prop("checked", was); }
  }

  return {
    /** Lee un set una vez; matchup(snapA, snapB, field) da los ataques de cada lado (null si no hacen daño directo) y sus velocidades finales. */
    snapshot,
    matchup,
    /** Valor por defecto de la casilla "activa" de una habilidad (Intimidate, Flash Fire...), o null si no tiene. */
    toggleDefault,
    data: {
      pokedex,
      baseOf,
      formesOf,
      megaStone,
      /** Sets por defecto que trae NCP para Champions: {especie: {nombre del set: {sps, nature, ability?, item, moves}}} */
      sets: JSON.parse(JSON.stringify(w.SETDEX_GEN10 || {})),
      moves: Object.keys(w.moves).filter((m) => m !== "(No Move)").sort(),
      items: [...w.items].sort(),
      abilities: [...w.abilities].sort(),
      natures: JSON.parse(JSON.stringify(w.NATURES)),
      typeChart: JSON.parse(JSON.stringify(w.typeChart)),
    },
    /** Habilidad y objeto que la calculadora pone por defecto para una forma (p. ej. la Mega Stone). */
    formeDefaults(forme) {
      const root = $("#p1");
      quiet(() => selectSpecies(root, forme));
      return { ability: root.find("select.ability").val() || "", item: megaStone[forme] || root.find("select.item").val() || "" };
    },
    /** Los dos sentidos a la vez: {a: [4 resultados de a contra b], b: [4 de b contra a], ms} */
    calculateBoth(a, b, field = {}) {
      const t0 = performance.now();
      quiet(() => { setSide("#p1", a); setSide("#p2", b); setField(field); });
      w.calculate();
      return { a: readSide(0, a.moves || []), b: readSide(1, b.moves || []), ms: Math.round(performance.now() - t0) };
    },
    /** attacker/defender: {forme, sps:{hp,at,df,sa,sd,sp}, nature, ability, item, moves[], fainted} (fainted = aliados caidos, para Last Respects) */
    calculate({ attacker, defender, field = {} }) {
      const t0 = performance.now();
      quiet(() => { setSide("#p1", attacker); setSide("#p2", defender); setField(field); });
      w.calculate();
      const moves = [];
      for (let i = 0; i < Math.max(1, (attacker.moves || []).length); i++) {
        const r = w.damageResults[0][i];
        moves.push({
          move: (attacker.moves || [])[i] || null,
          text: `${strip(r.description)}: ${r.damageText} -- ${strip(r.koChanceText)}`,
          damageText: r.damageText,
          koChanceText: strip(r.koChanceText),
          rolls: Array.from(r.damage || []),
        });
      }
      return { moves, ms: Math.round(performance.now() - t0) };
    },
  };
}
