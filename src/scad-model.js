// Model OpenSCAD jako bryła programu: kod + wartości parametrów -> geometria Three.js.
// Łączy interpreter (scad.js), operacje na bryłach (scad-geom.js), czcionkę i silnik Manifold.
import { runScad, ScadError } from './scad.js';
import { createScadGeometry } from './scad-geom.js';
import { glyphOutline } from './shapes.js';
import * as solid from './solid.js';

// Zwraca { geom, color, messages }; rzuca ScadError (z .line i .messages), gdy modelu nie da się zbudować
export function buildScad(source, values, L, timeLimit) {
  const M = solid.kernel();
  if (!M) throw new ScadError(L('Silnik brył jeszcze się nie załadował', 'The solid engine has not loaded yet'));
  const geo = createScadGeometry(M, glyphOutline);
  try {
    const r = runScad(source, values, { geo, L, timeLimit });
    let { obj } = r;
    if (r.dim === 2) {
      obj = obj.extrude(1);
      r.messages.push({
        level: 'info',
        text: L('Model jest płaski (2D) — nadano mu grubość 1 mm', 'The model is flat (2D) — it was made 1 mm thick'),
      });
    }
    const geom = obj && solid.fromManifold(obj);
    if (r.dim === 2) obj.delete();
    if (!geom || !geom.getAttribute('position').count) {
      const err = new ScadError(L('Kod nie tworzy żadnej bryły', 'The code does not create any solid'));
      err.messages = r.messages;
      throw err;
    }
    return { geom, color: r.color, messages: r.messages };
  } finally {
    geo.dispose();
  }
}
