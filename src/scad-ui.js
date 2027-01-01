// Panel parametrów i okno edycji modelu OpenSCAD (kod wykonuje scad-model.js, a obiektem na scenie zarządza app.js).
// Treść powstaje od razu w bieżącym języku: L(pl, en), dlatego elementy mają atrybut data-notr.
import { parseScad, scadParams, scadStep, scadValue } from './scad.js';
import { SCAD_SAMPLES } from './scad-samples.js';
import { ICONS } from './icons.js';

const esc = s =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// „hole_diameter” / „holeDiameter” -> „Hole diameter”, gdy parametr nie ma opisu w komentarzu
const pretty = n => {
  const s = n
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, (_, a, b) => a + ' ' + b.toLowerCase())
    .trim();
  return s ? s[0].toUpperCase() + s.slice(1) : n;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Tylko wartości różne od domyślnych; nieznane i niepoprawne są pomijane
export function cleanScadValues(prms, values) {
  const out = {};
  for (const p of prms) {
    if (!values || !(p.name in values)) continue;
    const v = scadValue(p, values[p.name]);
    if (!same(v, p.def)) out[p.name] = v;
  }
  return out;
}

// ---------------------------------------------------------------- panel parametrów
function field(p, v) {
  const id = `data-sp="${esc(p.name)}"`;
  const label = `<span>${esc(p.label || pretty(p.name))}</span>`;
  const title = `title="${esc(p.name)}"`;
  const step = scadStep(p);
  const lim = `${p.min !== undefined ? `min="${p.min}"` : ''} ${p.max !== undefined ? `max="${p.max}"` : ''}`;
  const name = esc(p.label || pretty(p.name));
  switch (p.kind) {
    case 'bool':
      return `<label class="check sp-check" ${title}><input type="checkbox" ${id} ${v ? 'checked' : ''}>${label}</label>`;
    case 'text':
      return `<label class="pf wide" ${title}>${label}<input type="text" ${id} value="${esc(v)}" ${p.maxLength ? `maxlength="${p.maxLength}"` : ''}></label>`;
    case 'select':
      return `<label class="pf wide" ${title}>${label}<select ${id}>${p.options
        .map((o, i) => `<option value="${i}" ${o.value === v ? 'selected' : ''}>${esc(o.label)}</option>`)
        .join('')}</select></label>`;
    case 'vec':
      return `<div class="pf wide" role="group" aria-label="${name}" ${title}>${label}<div class="sp-vec">${v
        .map(
          (x, i) =>
            `<input type="number" ${id} data-i="${i}" aria-label="${name} ${i + 1}" ${lim} step="any" value="${x}">`,
        )
        .join('')}</div></div>`;
    case 'range':
      // suwak i dokładne pole obok siebie
      return `<div class="pf sp-range" role="group" aria-label="${name}" ${title}>${label}<input type="range" ${id} data-slider aria-label="${name}" ${lim} step="${step}" value="${v}"><input type="number" ${id} aria-label="${name}" ${lim} step="any" value="${v}"></div>`;
    default:
      return `<label class="pf" ${title}>${label}<input type="number" ${id} ${lim} step="any" value="${v}"></label>`;
  }
}

const levelWord = (L, l) => (l === 'echo' ? 'ECHO' : l === 'warn' ? L('Uwaga', 'Warning') : 'Info');
export function scadMessagesHTML(messages, L) {
  if (!messages?.length) return '';
  return `<details class="deform sp-msgs" ${messages.some(m => m.level !== 'echo') ? 'open' : ''}><summary>${L('Komunikaty', 'Messages')} (${messages.length})</summary><ul>${messages
    .slice(0, 50)
    .map(
      m =>
        `<li class="${m.level}"><b>${levelWord(L, m.level)}${m.line ? ` · ${L('wiersz', 'line')} ${m.line}` : ''}:</b> ${esc(m.text)}</li>`,
    )
    .join('')}</ul></details>`;
}

export function scadPanelHTML(prms, values, messages, L) {
  const groups = new Map();
  for (const p of prms) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  const val = p => (values && p.name in values ? scadValue(p, values[p.name]) : p.def);
  let h = `<div id="scadPanel" data-notr><h4>${L('Parametry modelu', 'Model parameters')} <small>OpenSCAD</small></h4>`;
  if (!prms.length)
    h += `<p class="note">${L(
      'Ten kod nie ma parametrów. Aby je dodać, wpisz na początku kodu zmienne, np. „width = 20; // [5:100]”.',
      'This code has no parameters. To add some, put variables at the beginning of the code, e.g. “width = 20; // [5:100]”.',
    )}</p>`;
  for (const [g, list] of groups) {
    const body = `<div class="params">${list.map(p => field(p, val(p))).join('')}</div>`;
    h += g ? `<details class="sp-group" open><summary>${esc(g)}</summary>${body}</details>` : body;
  }
  h += `<div class="row2"><button class="btn" id="spEdit">${ICONS.pen}${L('Edytuj kod', 'Edit code')}</button><button class="btn" id="spSave">${ICONS.save}${L('Zapisz .scad', 'Save .scad')}</button></div>`;
  if (prms.length)
    h += `<button class="link" id="spReset">${L('Przywróć wartości domyślne', 'Restore default values')}</button>`;
  return h + `<div id="spMsgs" role="status">${scadMessagesHTML(messages, L)}</div></div>`;
}

// onChange(values) — po zatwierdzeniu wartości; zwraca false, gdy modelu nie udało się przeliczyć
export function bindScadPanel(root, prms, getValues, { onChange, onEdit, onSave }) {
  const byName = new Map(prms.map(p => [p.name, p]));
  const inputs = [...root.querySelectorAll('[data-sp]')];
  const of = name => inputs.filter(i => i.dataset.sp === name);
  const num = s => parseFloat(String(s).replace(',', '.'));

  const show = (p, v) => {
    for (const i of of(p.name)) {
      if (p.kind === 'bool') i.checked = v;
      else if (p.kind === 'select') i.value = p.options.findIndex(o => o.value === v);
      else i.value = p.kind === 'vec' ? v[+i.dataset.i] : v;
    }
  };
  const showAll = () => {
    const vals = getValues();
    for (const p of prms) show(p, p.name in vals ? scadValue(p, vals[p.name]) : p.def);
  };
  const read = (p, inp) => {
    if (p.kind === 'bool') return inp.checked;
    if (p.kind === 'text') return inp.value;
    if (p.kind === 'select') return p.options[+inp.value].value;
    if (p.kind === 'vec') return of(p.name).map(i => num(i.value));
    return num(inp.value);
  };
  for (const inp of inputs) {
    const p = byName.get(inp.dataset.sp);
    if (inp.dataset.slider !== undefined)
      inp.addEventListener('input', () => of(p.name).forEach(i => i !== inp && (i.value = inp.value)));
    inp.addEventListener('change', () => {
      const cur = getValues();
      // błędny wpis (np. puste pole liczby) wraca do poprzedniej wartości
      const prev = p.name in cur ? cur[p.name] : p.def;
      const raw = read(p, inp);
      const ok = (Array.isArray(raw) ? raw : [raw]).every(x => typeof x !== 'number' || isFinite(x));
      const v = ok ? scadValue(p, raw) : prev;
      show(p, v);
      if (!same(v, prev)) onChange(cleanScadValues(prms, { ...cur, [p.name]: v }));
    });
    if (inp.type === 'text' || inp.type === 'number')
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') inp.dispatchEvent(new Event('change'));
      });
  }
  root.querySelector('#spReset')?.addEventListener('click', () => {
    if (Object.keys(getValues()).length) onChange({});
  });
  root.querySelector('#spEdit').onclick = onEdit;
  root.querySelector('#spSave').onclick = onSave;
  return { showAll };
}

// ---------------------------------------------------------------- okno z kodem
// submit(code, name) buduje model; rzuca błąd, gdy się nie da — wtedy okno zostaje otwarte z opisem błędu.
export function scadDialog({ L, $, openModal, closeModal, pickCode, submit, code = null, name = null }) {
  const editing = code !== null;
  const text0 = editing ? code : SCAD_SAMPLES[0].code(L);
  let fileName = name || L(...SCAD_SAMPLES[0].name);
  openModal(`<div data-notr class="scad-dlg"><h2>${editing ? L('Kod modelu OpenSCAD', 'OpenSCAD model code') : L('Model OpenSCAD', 'OpenSCAD model')}</h2>
    ${
      editing
        ? ''
        : `<p>${L(
            'Otwórz plik .scad, wklej kod albo zacznij od przykładu. Parametry ustawisz potem w panelu obiektu.',
            'Open a .scad file, paste code or start from an example. You can then set the parameters in the object panel.',
          )}</p>
    <div class="row2"><button class="btn" id="scOpen">${ICONS.open}${L('Otwórz plik .scad…', 'Open a .scad file…')}</button>
    <select id="scSample" aria-label="${L('Przykład', 'Example')}">${SCAD_SAMPLES.map(s => `<option value="${s.id}">${L('Przykład', 'Example')}: ${L(...s.name)}</option>`).join('')}</select></div>`
    }
    <textarea id="scCode" class="code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" rows="18" aria-label="${L('Kod OpenSCAD', 'OpenSCAD code')}"></textarea>
    <div class="sc-state" role="status"><span id="scState"></span> <button class="link" id="scGoto" hidden>${L('Pokaż wiersz', 'Show line')}</button></div>
    <div class="modal-btns"><button class="btn primary" id="scOk">${editing ? L('Zastosuj', 'Apply') : L('Wstaw', 'Insert')}</button><button class="btn" id="scCancel">${L('Anuluj', 'Cancel')}</button></div></div>`);
  // kliknięcie obok okna albo Esc nie może skasować wpisanego kodu
  $('#modal').classList.add('sticky');
  const ta = $('#scCode');
  ta.value = text0;
  let errLine = 0;
  const state = (text, err, line) => {
    errLine = line || 0;
    $('#scState').textContent = (err && line ? `${L('Wiersz', 'Line')} ${line}: ` : '') + text;
    $('#scState').classList.toggle('err', !!err);
    $('#scGoto').hidden = !errLine;
  };
  const check = () => {
    if (!ta.value.trim()) return state(L('Wpisz lub wklej kod', 'Type or paste code'), false);
    try {
      parseScad(ta.value, L);
      const n = scadParams(ta.value, L).length;
      state(L(`Składnia poprawna · parametry: ${n}`, `Syntax is correct · parameters: ${n}`), false);
    } catch (err) {
      state(err.message, true, err.line);
    }
  };
  let timer = null;
  ta.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => ta.isConnected && check(), 350);
  });
  $('#scGoto').onclick = () => {
    const lines = ta.value.split('\n');
    const start = lines.slice(0, errLine - 1).reduce((n, s) => n + s.length + 1, 0);
    ta.focus();
    ta.setSelectionRange(start, start + (lines[errLine - 1] || '').length);
    ta.scrollTop = Math.max(0, (errLine - 6) * (ta.scrollHeight / lines.length));
  };
  if (!editing) {
    const load = (t, n) => {
      // insertText zostawia poprzedni kod w historii pola — Ctrl+Z go przywraca
      ta.focus();
      ta.select();
      if (!document.execCommand?.('insertText', false, t) || ta.value !== t) ta.value = t;
      fileName = n;
      ta.setSelectionRange(0, 0);
      ta.scrollTop = 0;
      check();
    };
    $('#scSample').onchange = e => {
      const s = SCAD_SAMPLES.find(x => x.id === e.target.value);
      load(s.code(L), L(...s.name));
    };
    $('#scOpen').onclick = async () => {
      const f = await pickCode();
      if (f && ta.isConnected) load(f.data.replace(/\r\n?/g, '\n'), f.name.replace(/\.scad$/i, ''));
    };
  }
  $('#scCancel').onclick = closeModal;
  $('#scOk').onclick = () => {
    clearTimeout(timer);
    $('#scOk').disabled = true;
    state(L('Obliczanie modelu…', 'Calculating the model…'), false);
    // chwila na odświeżenie okna — obliczenia zajmują główny wątek
    setTimeout(() => {
      try {
        submit(ta.value, fileName);
      } catch (err) {
        console.warn('OpenSCAD:', err);
        if (!ta.isConnected) return;
        const first = err.messages?.find(m => m.level === 'warn');
        state(err.message + (first ? ` (${first.text})` : ''), true, err.line || first?.line);
        $('#scOk').disabled = false;
      }
    }, 30);
  };
  check();
  ta.focus();
  ta.setSelectionRange(0, 0);
  ta.scrollTop = 0;
}
