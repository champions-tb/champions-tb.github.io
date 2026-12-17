// Sprites de Pokemon Showdown (gen5, 96x96). Nombres de NCP -> id de Showdown.
// Algunas Megas nuevas de Champions no tienen sprite en Showdown: se usa el de la especie base
// (cadena de alternativas en data-alt, la recorre el manejador de error de abajo).

const BASE = "https://play.pokemonshowdown.com/sprites/gen5/";
const toId = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const NO_HYPHEN = new Set(["Kommo-o", "Hakamo-o", "Jangmo-o", "Porygon-Z", "Ho-Oh", "Wo-Chien", "Chien-Pao", "Ting-Lu", "Chi-Yu"]);

/** Ids candidatos, del mas especifico al mas generico. baseOf: forma -> especie base (D.baseOf). */
export function spriteIds(forme, baseOf = {}) {
  const base = baseOf[forme] || forme;
  const ids = [];
  const mega = forme.match(/^Mega (.+?)(?: ([XYZ]))?$/);
  if (mega) ids.push(`${toId(mega[1])}-mega${mega[2] ? mega[2].toLowerCase() : ""}`, toId(mega[1]));
  else if (NO_HYPHEN.has(forme)) ids.push(toId(forme));
  else {
    const [head, ...rest] = forme.split("-");
    ids.push(rest.length ? `${toId(head)}-${toId(rest.join(""))}` : toId(head), toId(head));
  }
  if (base !== forme && !mega) ids.push(...spriteIds(base, baseOf));
  return [...new Set(ids)];
}

export function spriteImg(forme, baseOf, cls = "spr", alt2 = "") {
  const [first, ...alt] = spriteIds(forme, baseOf);
  return `<img class="${cls}" loading="lazy" alt="${alt2}" src="${BASE}${first}.png" data-alt="${alt.join(" ")}">`;
}

// Un solo manejador para todos los sprites: si falla, probar el siguiente id; si no queda ninguno, ocultar.
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.alt === undefined) return;
  const [next, ...rest] = img.dataset.alt.split(" ").filter(Boolean);
  if (next) { img.dataset.alt = rest.join(" "); img.src = BASE + next + ".png"; }
  else img.style.visibility = "hidden";
}, true);
