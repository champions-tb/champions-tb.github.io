// Pestaña de analisis: para cada tipo de ataque, cuantos Pokemon del equipo son debiles y cuantos lo resisten.
// Tabla de tipos de NCP; las habilidades siguen a immunityChecks() y a los modificadores de damage_MASTER.js.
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

export function createAnalysisView(ctx) {
  const { $, esc } = ctx;

  function show() {
    $("#ana-teamsel").innerHTML = ctx.teams().map((t) =>
      `<option value="${esc(t.id)}"${t.id === ctx.team().id ? " selected" : ""}>${esc(t.name)} (${t.members.length})</option>`).join("");
    const ms = ctx.members();
    if (!ms.length) { $("#ana-types").innerHTML = '<tbody><tr><td class="muted">This team is empty. Add Pokémon in the Builder tab.</td></tr></tbody>'; return; }
    const names = (l) => esc(l.map((x) => `${x.p.forme} ×${x.m}`).join("\n"));
    $("#ana-types").innerHTML = "<thead><tr><th>Attack type</th><th>Weak</th><th>Resist</th></tr></thead><tbody>" + TYPES.map((t) => {
      const hits = ms.map((p) => ({ p, m: effectiveness(ctx.D().typeChart, t, ctx.types(p.forme), p.ability) }));
      const weak = hits.filter((x) => x.m > 1), res = hits.filter((x) => x.m < 1); // inmune cuenta como resistencia
      return `<tr><th scope="row" class="type type-${t.toLowerCase()}">${t}</th>
        <td class="${weak.length > res.length ? "bad" : ""}" title="${names(weak)}">${weak.length}</td>
        <td class="${res.length > weak.length ? "good" : ""}" title="${names(res)}">${res.length}</td></tr>`;
    }).join("") + "</tbody>";
  }
  $("#ana-teamsel").addEventListener("change", (e) => { ctx.selectTeam(e.target.value); show(); });
  return { show };
}
