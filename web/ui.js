// Ayudas de accesibilidad compartidas por las pestañas: conservar el foco al redibujar, avisos para lectores de pantalla
// y filas de tabla que se despliegan (lo mismo que sale al pasar el raton, pero tambien con teclado y en el movil).

const KEYS = ["f", "sp", "boost", "x", "side", "flag", "i", "rm", "save", "details", "pick", "n", "tm"]; // data-* que identifican un control
function focusKey(el) {
  if (el.id) return "#" + CSS.escape(el.id);
  const k = KEYS.filter((x) => el.dataset[x] !== undefined).map((x) => `[data-${x}="${CSS.escape(el.dataset[x])}"]`).join("");
  return k && el.tagName.toLowerCase() + k;
}
/** Ejecuta render() (que rehace el contenido de box) y, si el foco estaba dentro, lo devuelve al mismo control o a `fallback`. */
export function keepFocus(box, render, fallback = '[data-f="species"]') {
  const el = document.activeElement, inside = el !== box && box.contains(el);
  const card = inside && el.closest(".card[data-k]")?.dataset.k, key = inside && focusKey(el);
  render();
  if (!inside || box.contains(document.activeElement)) return;
  const scope = (card && box.querySelector(`.card[data-k="${card}"]`)) || box;
  ((key && scope.querySelector(key)) || (key === 'select[data-f="forme"]' && scope.querySelector('[data-f="nature"]')) || scope.querySelector(fallback))?.focus({ preventScroll: true });
}

/** Al salir de un campo con Tab, "change" llega antes de que el foco pase al siguiente: esperar a que pase antes de redibujar. */
export const settle = () => new Promise((r) => setTimeout(r));

let timer = null;
/** Aviso para lectores de pantalla. Espera un poco: si llegan varios seguidos (p. ej. al mover un slider) solo se lee el ultimo. */
export function announce(text) {
  clearTimeout(timer);
  timer = setTimeout(() => { document.getElementById("live").textContent = text; }, 500);
}

/** Boton con el nombre de una fila que se despliega (ver toggleMore). `html` ya escapado. */
export const moreButton = (html) => `<button class="more-btn" data-more aria-expanded="false">${html}</button>`;
/** Abre o cierra debajo de la fila del boton otra fila con `html` (ya escapado). */
export function toggleMore(btn, html) {
  const tr = btn.closest("tr"), open = btn.getAttribute("aria-expanded") !== "true";
  btn.setAttribute("aria-expanded", open);
  if (!open) { tr.nextElementSibling.remove(); return; }
  const row = document.createElement("tr");
  row.className = "more";
  row.innerHTML = `<td colspan="${tr.cells.length}">${html}</td>`;
  tr.after(row);
}
