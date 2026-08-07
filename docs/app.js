/* =========================================================================
   Jolly Premiershit · archivio storico
   SPA senza dipendenze: legge i JSON generati da tools/build.mjs.
   Routing su hash: #/<stagione>/<vista>?<parametri>   ·   #/albo
   ========================================================================= */

const DATA = 'data/';
const app = document.getElementById('app');
const tabsEl = document.getElementById('tabs');
const seasonSel = document.getElementById('season');

const state = {
  index: null,
  seasons: new Map(), // id -> json
  tabellini: new Map(), // "<stagione>-<giornata>" -> tabellini della giornata
  seasonId: null,
  view: 'classifica',
  params: new URLSearchParams(),
  sort: null, // { key, dir }
};

/* ------------------------------------------------------------- utilities */

const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const nf = (dec) => new Intl.NumberFormat('it-IT', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const f0 = nf(0), f1 = nf(1), f2 = nf(2), f3 = nf(3);

/** Numero formattato in italiano; `—` quando il dato manca. */
const n = (v, dec = 0) => (v == null || v === '' || Number.isNaN(v) ? '<span class="dim">—</span>' : (dec === 0 ? f0 : dec === 1 ? f1 : dec === 2 ? f2 : f3).format(v));

const RUOLI = { P: 'Portieri', D: 'Difensori', C: 'Centrocampisti', A: 'Attaccanti', '?': 'Altri' };

// Le due famiglie di punteggio, da tenere sempre distinte nelle etichette:
// i fantapunti comprendono il modificatore (e decidono i gol), i punti no.
const FANTA = 'Fantapunti · col modificatore';
const NORM = 'Punti · senza modificatore';

const formaHtml = (forma, last = 6) =>
  !forma || !forma.length ? '' :
    `<span class="forma" title="Ultime ${Math.min(last, forma.length)} (più recente a destra)">` +
    forma.slice(-last).map((r) => `<i class="${r}">${r}</i>`).join('') + '</span>';

/** Squadra + allenatore, con ellissi su schermi stretti. */
const teamCell = (nome, allenatore) =>
  `<span class="teamcell"><b>${h(nome)}</b>${allenatore ? ` <small class="hide-sm">${h(allenatore)}</small>` : ''}</span>`;

function setHash(view, params) {
  const q = params && [...params.keys()].length ? '?' + params.toString() : '';
  // Le viste globali vivono su un hash senza stagione.
  location.hash = GLOBALI[view] ? `#/${view}${q}` : `#/${state.seasonId}/${view}${q}`;
}

/* ------------------------------------------------------------------ dati */

async function loadIndex() {
  const r = await fetch(`${DATA}index.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`index.json non raggiungibile (HTTP ${r.status})`);
  return r.json();
}

async function loadSeason(id) {
  if (state.seasons.has(id)) return state.seasons.get(id);
  const r = await fetch(`${DATA}${encodeURIComponent(id)}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`dati stagione ${id} non raggiungibili (HTTP ${r.status})`);
  const j = await r.json();
  state.seasons.set(id, j);
  return j;
}

/* ---------------------------------------------------------------- tabelle */

/**
 * Tabella ordinabile. `cols` = [{ key, label, title, cls, dec, l, sticky, hide, get, html, sortable:false }].
 * `opts.id` identifica la tabella: l'ordinamento è per tabella, così due tabelle
 * nella stessa vista (es. migliori e peggiori punteggi) non si ordinano insieme.
 */
function table(cols, rows, opts = {}) {
  const tid = opts.id ?? 'main';
  const s = state.sort && state.sort.tid === tid ? state.sort : null;
  let data = rows.slice();
  if (s) {
    const col = cols.find((c) => c.key === s.key);
    if (col) {
      const val = (r) => (col.get ? col.get(r) : r[col.key]);
      data.sort((a, b) => {
        const x = val(a), y = val(b);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'it');
        return s.dir === 'asc' ? cmp : -cmp;
      });
    }
  }
  // Riga di raggruppamento: serve a separare i blocchi di metriche omogenee
  // (fantapunti col modificatore contro punti normali) senza allungare i titoli.
  let groupRow = '';
  if (cols.some((c) => c.group)) {
    const spans = [];
    for (const c of cols) {
      const last = spans[spans.length - 1];
      if (last && last.group === (c.group ?? null)) last.n++;
      else spans.push({ group: c.group ?? null, n: 1, hide: c.hide });
      if (c.group && !c.hide) spans[spans.length - 1].hide = false;
    }
    groupRow = '<tr class="grouprow">' + spans.map((s) =>
      `<th colspan="${s.n}" class="${[s.group ? 'g' : '', s.hide ? 'hide-sm' : ''].filter(Boolean).join(' ')}">` +
      `${s.group ? h(s.group) : ''}</th>`).join('') + '</tr>';
  }

  const th = cols.map((c) => {
    const sortable = c.sortable !== false;
    const active = s && s.key === c.key;
    const aria = !sortable ? '' : ` aria-sort="${active ? (s.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"`;
    return `<th class="${[c.l ? 'l' : '', c.sticky ? 'sticky' : '', c.hide ? 'hide-sm' : '', c.cls ?? '', sortable ? 'sortable' : ''].filter(Boolean).join(' ')}"${aria}` +
      `${sortable ? ` data-sort="${h(c.key)}" data-table="${h(tid)}" tabindex="0" role="button"` : ''}${c.title ? ` title="${h(c.title)}"` : ''}>` +
      `${h(c.label)}${active ? `<span class="arrow"> ${s.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`;
  }).join('');

  const tr = data.map((r, i) => {
    const cls = opts.rowClass ? opts.rowClass(r, i) : '';
    const tds = cols.map((c) => {
      const cell = c.html ? c.html(r, i) : c.dec != null ? n(c.get ? c.get(r) : r[c.key], c.dec) : h(c.get ? c.get(r) : r[c.key] ?? '');
      return `<td class="${[c.l ? 'l' : '', c.sticky ? 'sticky' : '', c.hide ? 'hide-sm' : '', c.cls ?? ''].filter(Boolean).join(' ')}">${cell}</td>`;
    }).join('');
    return `<tr${cls ? ` class="${cls}"` : ''}>${tds}</tr>`;
  }).join('');

  return `<div class="tablewrap"><table><thead>${groupRow}<tr>${th}</tr></thead><tbody>${tr || `<tr><td colspan="${cols.length}" class="l"><div class="empty">Nessun dato.</div></td></tr>`}</tbody></table></div>`;
}

/* -------------------------------------------------------------- classifica */

function viewClassifica(s) {
  const gruppi = classificheOrdinate(s);
  if (!gruppi.length) return emptyState('Nessuna classifica', 'Il backup di questa stagione non contiene classifiche.');

  const gid = Number(state.params.get('g')) || s.campionatoGironeId || gruppi[0].gironeId;
  const cur = gruppi.find((c) => c.gironeId === gid) ?? gruppi[0];
  const ultimo = cur.righe.length;

  const cols = [
    { key: 'pos', label: '#', l: true, sticky: true, cls: 'pos', html: (r) => `${r.pos}${r.pos === 1 ? ' <span class="chip chip--gold" title="Vincitore">★</span>' : ''}` },
    { key: 'nome', label: 'Squadra', l: true, sticky: true, html: (r) => teamCell(r.nome, r.allenatore) },
    { key: 'pt', label: 'Pt', title: 'Punti', cls: 'strong', dec: 0 },
    { key: 'g', label: 'G', title: 'Partite giocate', dec: 0, hide: true },
    { key: 'v', label: 'V', dec: 0 },
    { key: 'n', label: 'N', dec: 0 },
    { key: 'p', label: 'P', dec: 0 },
    { key: 'gf', label: 'GF', title: 'Gol fatti', dec: 0, cls: 'sep' },
    { key: 'gs', label: 'GS', title: 'Gol subiti', dec: 0 },
    { key: 'dr', label: 'DR', title: 'Differenza reti', html: (r) => `${r.dr > 0 ? '+' : ''}${f0.format(r.dr)}` },
    { key: 'mi', label: 'MI', title: 'Media inglese: punti − 2 × partite giocate', get: (r) => r.pt - 2 * r.g, html: (r) => { const v = r.pt - 2 * r.g; return `<span class="${v > 0 ? 'res V' : v < 0 ? 'dim' : ''}">${v > 0 ? '+' : ''}${f0.format(v)}</span>`; } },
    { key: 'forma', label: 'Forma', title: 'Ultime 6 giornate', sortable: false, cls: 'sep', html: (r) => formaHtml(r.forma) },

    { group: FANTA, key: 'mediaFp', label: 'Media', title: 'Media fantapunti (comprende il modificatore)', dec: 2, cls: 'sep strong' },
    { group: FANTA, key: 'totFp', label: 'Totale', title: 'Fantapunti totali (col modificatore)', dec: 1, hide: true },
    { group: FANTA, key: 'maxFp', label: 'Max', title: 'Miglior fantapunteggio', dec: 1, hide: true },
    { group: FANTA, key: 'minFp', label: 'Min', title: 'Peggior fantapunteggio', dec: 1, hide: true },
    { group: FANTA, key: 'mediaSub', label: 'Avv.', title: 'Media fantapunti dell’avversario: bassa = FantaCulo, alta = FantaSfiga', dec: 2 },

    { group: NORM, key: 'mediaFpBase', label: 'Media', title: 'Media punti senza modificatore', dec: 2, cls: 'sep', hide: true },
    { group: NORM, key: 'totFpBase', label: 'Totale', title: 'Punti totali senza modificatore', dec: 1, hide: true },
    { group: NORM, key: 'mediaSubBase', label: 'Avv.', title: 'Media punti dell’avversario, senza modificatore', dec: 2, hide: true },

    { key: 'casa', label: 'Casa', title: 'Vittorie-pareggi-sconfitte e reti in casa', l: true, hide: true, cls: 'sep', sortable: false, html: (r) => `<span class="dim">${r.vc}-${r.nc}-${r.pc}</span> ${r.gfc}:${r.gsc}` },
    { key: 'fuori', label: 'Fuori', title: 'Vittorie-pareggi-sconfitte e reti fuori casa', l: true, hide: true, sortable: false, html: (r) => `<span class="dim">${r.vf}-${r.nf}-${r.pf}</span> ${r.gff}:${r.gsf}` },
  ];
  if (cur.righe.some((r) => r.devSt)) {
    cols.splice(cols.findIndex((c) => c.key === 'mediaSub'), 0,
      { group: FANTA, key: 'devSt', label: 'DSt', title: 'Deviazione standard dei fantapunti: quanto è stato costante', dec: 2, hide: true });
  }
  if (cur.righe.some((r) => r.pen)) {
    cols.splice(3, 0, { key: 'pen', label: 'B/M', title: 'Bonus o malus in punti assegnato dalla lega', dec: 0 });
  }

  // Selezione a due livelli: prima la competizione, poi il girone (solo se ce n'è più d'uno).
  const comps = [...new Map(gruppi.map((c) => [c.compId, { id: c.compId, nome: c.comp }])).values()];
  const fratelli = gruppi.filter((c) => c.compId === cur.compId);

  return `
  ${comps.length > 1 || fratelli.length > 1 ? `<div class="toolbar">
    ${comps.length > 1 ? segmented(comps.map((c) => ({
      id: fratelli.length && c.id === cur.compId ? cur.gironeId : gruppi.find((g) => g.compId === c.id).gironeId,
      label: c.nome,
      active: c.id === cur.compId,
    })), 'g') : ''}
    ${fratelli.length > 1 ? segmented(fratelli.map((c) => ({
      id: c.gironeId, label: etichettaGirone(c), active: c.gironeId === cur.gironeId,
    })), 'g') : ''}
  </div>` : ''}
  <div class="viewhead">
    <div>
      <h2>${h(cur.comp || 'Classifica')}${cur.girone && !/unico/i.test(cur.girone) ? ` · ${h(cur.girone)}` : ''}</h2>
      <p>${cur.righe.length} squadre · ${cur.giornate} giornate disputate${cur.fonte === 'ricalcolo' ? ' · <b>classifica ricalcolata dagli incontri</b>' : ''}</p>
    </div>
  </div>
  ${table(cols, cur.righe, {
    id: `classifica-${cur.gironeId}`,
    rowClass: (r) => (r.pos === 1 ? 'z-champ' : r.pos === ultimo && ultimo > 3 ? 'z-last' : ''),
  })}
  ${recordPanels(cur)}`;
}

function recordPanels(cur) {
  if (!cur.righe.some((r) => r.migliore)) return '';
  const attacco = cur.righe.slice().sort((a, b) => b.gf - a.gf)[0];
  const difesa = cur.righe.slice().sort((a, b) => a.gs - b.gs)[0];
  const media = cur.righe.slice().sort((a, b) => b.mediaFp - a.mediaFp)[0];
  const mediaNorm = cur.righe.slice().sort((a, b) => b.mediaFpBase - a.mediaFpBase)[0];
  const clean = cur.righe.filter((r) => r.cleanSheet != null).sort((a, b) => b.cleanSheet - a.cleanSheet)[0];
  const filotto = cur.righe.filter((r) => r.filottoV != null).sort((a, b) => b.filottoV - a.filottoV)[0];
  // Fortuna del sorteggio: chi ha incontrato avversari nel loro giorno peggiore
  // (FantaCulo) e chi li ha trovati al meglio (FantaSfiga). Si misura sulla media
  // punti dell'avversario, senza modificatore: è il rendimento della rosa che ha
  // affrontato, non quanto l'ha aiutato il suo modulo.
  const conAvv = cur.righe.filter((r) => r.mediaSubBase);
  const culo = conAvv.slice().sort((a, b) => a.mediaSubBase - b.mediaSubBase)[0];
  const sfiga = conAvv.slice().sort((a, b) => b.mediaSubBase - a.mediaSubBase)[0];
  const item = (k, v, d) => `<dt>${k}</dt><dd>${v}${d ? ` <span class="dim">${d}</span>` : ''}</dd>`;
  return `
  <div class="grid" style="margin-top:0.75rem">
    <div class="panel"><h3>Primati della competizione</h3><dl class="deflist">
      ${item('Miglior attacco', h(attacco.nome), `${attacco.gf} gol`)}
      ${item('Miglior difesa', h(difesa.nome), `${difesa.gs} gol`)}
      ${item('Miglior media fanta', h(media.nome), f2.format(media.mediaFp))}
      ${mediaNorm.mediaFpBase ? item('Miglior media punti', h(mediaNorm.nome), f2.format(mediaNorm.mediaFpBase)) : ''}
      ${clean && clean.cleanSheet ? item('Più partite senza subire', h(clean.nome), `${clean.cleanSheet}`) : ''}
      ${filotto && filotto.filottoV ? item('Filotto di vittorie', h(filotto.nome), `${filotto.filottoV}`) : ''}
    </dl></div>
    <div class="panel"><h3>Fortuna del calendario</h3><dl class="deflist">
      ${culo ? item('FantaCulo', h(culo.nome), `avversari a ${f2.format(culo.mediaSubBase)} di media punti`) : ''}
      ${sfiga ? item('FantaSfiga', h(sfiga.nome), `avversari a ${f2.format(sfiga.mediaSubBase)} di media punti`) : ''}
    </dl>
    </div>
  </div>`;
}

const etichettaGirone = (c) => (/unico/i.test(c.girone) ? c.comp : c.girone);

/** Campionato primo, poi le altre competizioni nell'ordine dei gironi. */
function classificheOrdinate(s) {
  return s.classifiche.slice().sort((a, b) => {
    if (a.gironeId === s.campionatoGironeId) return -1;
    if (b.gironeId === s.campionatoGironeId) return 1;
    return a.compId - b.compId || a.gironeId - b.gironeId;
  });
}

function segmented(items, param) {
  return `<div class="segmented" role="group" data-param="${h(param)}">` +
    items.map((i) => `<button type="button" data-val="${h(i.id)}" aria-pressed="${i.active ? 'true' : 'false'}">${h(i.label)}</button>`).join('') +
    '</div>';
}

/* --------------------------------------------------------------- calendario */

/** "36a" → "36ª"; le etichette non numeriche (Finale, Semifinale A) restano invariate. */
const gLabel = (l) => String(l ?? '').replace(/^(\d+)a$/, '$1ª');

function viewCalendario(s) {
  const comps = [...new Map(s.calendario.map((m) => [m.compId, { id: m.compId, nome: m.comp }])).values()]
    .sort((a, b) => a.id - b.id);
  const compId = Number(state.params.get('c')) || comps[0]?.id;
  const inComp = s.calendario.filter((m) => m.compId === compId);
  const giornate = [...new Set(inComp.map((m) => m.gio))].sort((a, b) => a - b);
  const sq = state.params.get('sq') || '';

  const ultimaGiocata = [...inComp].filter((m) => m.giocata).map((m) => m.gio).sort((a, b) => b - a)[0] ?? giornate[0];
  const gio = sq ? null : Number(state.params.get('gio')) || ultimaGiocata;

  const mostrati = sq
    ? inComp.filter((m) => m.casaId === Number(sq) || m.ospiteId === Number(sq))
    : inComp.filter((m) => m.gio === gio);

  const idx = giornate.indexOf(gio);
  const label = mostrati.find((m) => m.gio === gio)?.label;

  const squadre = s.squadre.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'it'));

  return `
  <div class="toolbar">
    ${comps.length > 1 ? segmented(comps.map((c) => ({ id: c.id, label: c.nome, active: c.id === compId })), 'c') : ''}
    ${!sq ? `<div class="pager">
      <button type="button" data-gio="${giornate[idx - 1] ?? ''}" ${idx <= 0 ? 'disabled' : ''} aria-label="Giornata precedente">‹</button>
      <select id="gio-select" aria-label="Giornata">
        ${giornate.map((g) => {
          const l = inComp.find((m) => m.gio === g)?.label;
          return `<option value="${g}"${g === gio ? ' selected' : ''}>${h(gLabel(l) || `${g}ª`)} — Serie A ${g}ª</option>`;
        }).join('')}
      </select>
      <button type="button" data-gio="${giornate[idx + 1] ?? ''}" ${idx < 0 || idx >= giornate.length - 1 ? 'disabled' : ''} aria-label="Giornata successiva">›</button>
    </div>` : ''}
    <div class="field">
      <label for="sq-select">Squadra</label>
      <select id="sq-select">
        <option value="">tutte (per giornata)</option>
        ${squadre.map((t) => `<option value="${t.id}"${String(t.id) === sq ? ' selected' : ''}>${h(t.nome)}</option>`).join('')}
      </select>
    </div>
  </div>

  <div class="viewhead">
    <div>
      <h2>${sq ? h(s.squadre.find((t) => t.id === Number(sq))?.nome ?? '') : label ? `${h(gLabel(label))} giornata` : `Giornata ${gio}`}</h2>
      <p>${sq
        ? `tutte le partite di ${h(comps.find((c) => c.id === compId)?.nome ?? '')} · ${mostrati.filter((m) => !m.riposo).length} incontri${
            mostrati.filter((m) => m.riposo).length ? ` · ${mostrati.filter((m) => m.riposo).length} turni di riposo` : ''}`
        : `${h(comps.find((c) => c.id === compId)?.nome ?? '')} · corrisponde alla ${gio}ª giornata di Serie A`}</p>
    </div>
  </div>

  ${sq ? matchTableSquadra(mostrati, Number(sq)) : matchList(mostrati, true)}`;
}

function matchList(matches, showGirone) {
  if (!matches.length) return emptyState('Nessun incontro', 'Non ci sono partite per questa selezione.');
  const perGirone = new Map();
  for (const m of matches) {
    const k = showGirone ? m.girone : '';
    if (!perGirone.has(k)) perGirone.set(k, []);
    perGirone.get(k).push(m);
  }
  return [...perGirone.entries()].map(([girone, list]) => `
    <div class="panel panel--flush" style="margin-bottom:0.75rem">
      ${girone && !/unico/i.test(girone) ? `<div class="rowhead">${h(girone)}<span>${list.filter((m) => !m.riposo).length} incontri</span></div>` : ''}
      <div class="matchlist">${list.map(matchRow).join('')}</div>
    </div>`).join('');
}

function matchRow(m) {
  if (m.riposo) {
    const chi = m.casa && m.casa !== '0' ? m.casa : m.ospite;
    return `<div class="match match--rest"><div class="match__t"><b>${h(chi)}</b> <span class="match__score">riposa</span></div></div>`;
  }
  if (!m.giocata) {
    return `<div class="match">
      <div class="match__t match__t--a"><b>${h(m.casa)}</b></div>
      <div class="match__score dim">–</div>
      <div class="match__t"><b>${h(m.ospite)}</b></div>
    </div>`;
  }
  const vc = m.golCasa > m.golOspite, vo = m.golOspite > m.golCasa;
  // Il risultato è il collegamento al tabellino della partita.
  return `<div class="match">
    <div class="match__t match__t--a">
      <span class="match__fp" title="fantapunti">${f1.format(m.fpCasa)}</span>
      <b style="${vc ? 'font-weight:700' : ''}">${h(m.casa)}</b>
    </div>
    <a class="match__score match__score--link" href="#/${encodeURIComponent(state.seasonId)}/partita?i=${m.id}"
       title="Apri il tabellino">${m.golCasa}<span class="dim">–</span>${m.golOspite}</a>
    <div class="match__t">
      <b style="${vo ? 'font-weight:700' : ''}">${h(m.ospite)}</b>
      <span class="match__fp" title="fantapunti">${f1.format(m.fpOspite)}</span>
    </div>
  </div>`;
}

function matchTableSquadra(matches, sqId) {
  const rows = matches.filter((m) => !m.riposo).map((m) => {
    const casa = m.casaId === sqId;
    const gf = casa ? m.golCasa : m.golOspite, gs = casa ? m.golOspite : m.golCasa;
    return {
      id: m.id, gio: m.gio, label: m.label, dove: casa ? 'Casa' : 'Fuori',
      avv: casa ? m.ospite : m.casa,
      gf, gs, ris: gf > gs ? 'V' : gf === gs ? 'N' : 'P',
      fp: casa ? m.fpCasa : m.fpOspite,
      fpAvv: casa ? m.fpOspite : m.fpCasa,
      giocata: m.giocata,
    };
  }).sort((a, b) => a.gio - b.gio);

  const riposi = matches.filter((m) => m.riposo).length;
  const cols = [
    { key: 'gio', label: 'G.', l: true, sticky: true, html: (r) => (r.giocata ? `<a href="#/${encodeURIComponent(state.seasonId)}/partita?i=${r.id}" title="Apri il tabellino">${h(gLabel(r.label) || r.gio + 'ª')}</a>` : h(gLabel(r.label) || r.gio + 'ª')) },
    { key: 'dove', label: '', l: true, html: (r) => `<span class="chip">${r.dove === 'Casa' ? 'C' : 'F'}</span>` },
    { key: 'avv', label: 'Avversario', l: true, html: (r) => `<b>${h(r.avv)}</b>` },
    { key: 'ris', label: '', html: (r) => (r.giocata ? `<span class="res ${r.ris}">${r.ris}</span>` : '<span class="dim">–</span>') },
    { key: 'gol', label: 'Risultato', get: (r) => r.gf - r.gs, html: (r) => (r.giocata ? `<b>${r.gf}–${r.gs}</b>` : '<span class="dim">–</span>') },
    { key: 'fp', label: 'Fantapunti', dec: 1, cls: 'sep strong' },
    { key: 'fpAvv', label: 'Avversario', dec: 1 },
    { key: 'diff', label: 'Δ', get: (r) => (r.fp ?? 0) - (r.fpAvv ?? 0), html: (r) => { const d = (r.fp ?? 0) - (r.fpAvv ?? 0); return `<span class="${d > 0 ? 'res V' : d < 0 ? 'res P' : 'dim'}">${d > 0 ? '+' : ''}${f1.format(d)}</span>`; } },
    { key: 'gioSA', label: 'Serie A', get: (r) => r.gio, dec: 0, hide: true, title: 'Giornata di Serie A corrispondente' },
  ];
  return table(cols, rows, { id: 'squadra' });
}

/* --------------------------------------------------------------------- rose */

function viewRose(s) {
  if (!s.rose.some((r) => r.giocatori.length)) return emptyState('Nessuna rosa', 'Il backup di questa stagione non contiene le rose.');
  const sqId = Number(state.params.get('sq')) || s.squadre[0].id;
  const team = s.squadre.find((t) => t.id === sqId) ?? s.squadre[0];
  const rosa = s.rose.find((r) => r.squadraId === team.id)?.giocatori ?? [];
  const q = (state.params.get('q') ?? '').toLowerCase();
  const filtered = q ? rosa.filter((p) => p.nome.toLowerCase().includes(q) || (p.serieA ?? '').toLowerCase().includes(q)) : rosa;

  const camp = s.classifiche.find((c) => c.gironeId === s.campionatoGironeId);
  const riga = camp?.righe.find((r) => r.squadraId === team.id);

  const gruppi = ['P', 'D', 'C', 'A', '?'].map((ruolo) => ({ ruolo, players: filtered.filter((p) => p.ruolo === ruolo) })).filter((g) => g.players.length);

  // MV e FM valgono solo per chi ha giocato: senza presenze mostriamo un trattino
  // invece di uno 0,00 che sembrerebbe un rendimento reale.
  const perGiocate = (key) => (p) => (p.pres ? n(p[key], 2) : '<span class="dim">—</span>');

  const cols = (ruolo) => [
    { key: 'costo', label: 'Costo', title: 'Crediti pagati all’asta o al mercato', dec: 0 },
    { key: 'nome', label: 'Giocatore', l: true, sticky: true, html: (p) => cellaNome(p.nome) },
    { key: 'serieA', label: 'Squadra', l: true, html: (p) => (/^\{/.test(p.serieA) ? `<span class="dim">${h(p.serieA.replace(/[{}]/g, '').toLowerCase())}</span>` : h(p.serieA)) },
    { key: 'pres', label: 'Pres', title: 'Presenze in Serie A', dec: 0, cls: 'sep' },
    { key: 'mv', label: 'MV', title: 'Media voto', html: perGiocate('mv') },
    { key: 'fm', label: 'FM', title: 'Fantamedia', cls: 'strong', html: perGiocate('fm') },
    ...(ruolo === 'P'
      ? [{ key: 'gs', label: 'GS', title: 'Gol subiti', dec: 0, cls: 'sep' }, { key: 'rp', label: 'RP', title: 'Rigori parati', dec: 0 }]
      : [{ key: 'gf', label: 'Gol', dec: 0, cls: 'sep' }, { key: 'ass', label: 'Ass', title: 'Assist', dec: 0 }]),
    { key: 'amm', label: 'Amm', title: 'Ammonizioni', dec: 0, hide: true },
    { key: 'esp', label: 'Esp', title: 'Espulsioni', dec: 0, hide: true },
  ];

  return `
  <div class="toolbar">
    <div class="field">
      <label for="rosa-select">Squadra</label>
      <select id="rosa-select">
        ${s.squadre.map((t) => `<option value="${t.id}"${t.id === team.id ? ' selected' : ''}>${h(t.nome)}</option>`).join('')}
      </select>
    </div>
    <input type="search" id="rosa-q" placeholder="Cerca giocatore o squadra…" value="${h(state.params.get('q') ?? '')}" aria-label="Cerca nella rosa">
  </div>

  <div class="viewhead">
    <div>
      <h2>${h(team.nome)}</h2>
      <p>${h(team.allenatore)} · ${rosa.length} tesserati${riga ? ` · ${riga.pos}º in ${h(camp.comp)} con ${riga.pt} punti` : ''}${
        rosa.some((p) => p.costo) ? ` · ${f0.format(rosa.reduce((a, p) => a + (p.costo ?? 0), 0))} crediti spesi` : ''
      }${team.crediti != null ? `, ${f0.format(team.crediti)} residui` : ''}</p>
    </div>
    ${riga ? `<div>${formaHtml(riga.forma)}</div>` : ''}
  </div>

  ${filtered.length ? gruppi.map((g) => `
    <div class="panel panel--flush" style="margin-bottom:0.75rem">
      <div class="rowhead">${RUOLI[g.ruolo]}<span>${g.players.length}${g.players.some((p) => p.costo) ? ` · ${f0.format(g.players.reduce((a, p) => a + (p.costo ?? 0), 0))} crediti` : ''}</span></div>
      ${table(cols(g.ruolo), g.players, { id: `rosa-${g.ruolo}` })}
    </div>`).join('') : emptyState('Nessun risultato', `Nessun giocatore corrisponde a “${state.params.get('q')}”.`)}`;
}

/* -------------------------------------------------------------- statistiche */

function viewStatistiche(s) {
  const st = s.statistiche;
  const camp = s.classifiche.find((c) => c.gironeId === s.campionatoGironeId);
  if (!camp) return emptyState('Nessuna statistica', 'Serve un campionato con incontri disputati.');

  // posizione minima/massima e giornate al comando, dai dati di andamento
  const cammino = camp.righe.map((r) => {
    const a = s.andamento[r.squadraId] ?? [];
    const pos = a.map((x) => x.pos);
    return {
      nome: r.nome, allenatore: r.allenatore, pos: r.pos,
      migliore: pos.length ? Math.min(...pos) : null,
      peggiore: pos.length ? Math.max(...pos) : null,
      alComando: pos.filter((p) => p === 1).length,
      inZonaUltima: pos.filter((p) => p === camp.righe.length).length,
    };
  });

  const perf = (list, id, dec = 1) => table([
    { key: 'gio', label: 'G.', l: true, dec: 0 },
    { key: 'squadra', label: 'Squadra', l: true, sticky: true, html: (r) => `<b>${h(r.squadra)}</b>` },
    { key: 'casa', label: '', l: true, html: (r) => `<span class="chip">${r.casa ? 'C' : 'F'}</span>` },
    { key: 'avv', label: 'Avversario', l: true },
    { key: 'gol', label: 'Gol', dec: 0 },
    { key: 'fp', label: 'Fanta', title: 'Fantapunti, col modificatore', dec, cls: 'strong' },
    { key: 'punti', label: 'Punti', title: 'Punteggio normale, senza modificatore', dec, cls: 'dim' },
  ], list, { id });

  return `
  <div class="grid">
    <div class="panel"><h3>${h(camp.comp)} in numeri</h3><dl class="deflist">
      <dt>Partite disputate</dt><dd>${n(st.partite)}</dd>
      <dt>Gol totali</dt><dd>${n(st.golTotali)}</dd>
      <dt>Media gol per partita</dt><dd>${n(st.mediaGol, 2)}</dd>
      <dt>Vittorie in casa</dt><dd>${n(st.vittorieCasa)}</dd>
      <dt>Pareggi</dt><dd>${n(st.pareggi)}</dd>
      <dt>Vittorie fuori</dt><dd>${n(st.vittorieFuori)}</dd>
      <dt>Fantapunti ufficiali</dt><dd>${h(s.fantapuntiUfficiali)}</dd>
    </dl></div>
    <div class="panel"><h3>Media punti: fanta contro normali</h3>
      ${table([
        { key: 'pos', label: '#', l: true, cls: 'pos', dec: 0 },
        { key: 'nome', label: 'Squadra', l: true, sticky: true, html: (r) => `<b>${h(r.nome)}</b>` },
        { group: FANTA, key: 'mediaFp', label: 'Media', title: 'Media fantapunti, col modificatore', dec: 2, cls: 'sep strong' },
        { group: NORM, key: 'mediaFpBase', label: 'Media', title: 'Media punti, senza modificatore', dec: 2, cls: 'sep' },
        { key: 'delta', label: 'Apporto', title: 'Quanto vale il modificatore, in punti per giornata',
          get: (r) => +(r.mediaFp - r.mediaFpBase).toFixed(3),
          html: (r) => { const d = r.mediaFp - r.mediaFpBase; return `<span class="${d > 0 ? 'res V' : d < 0 ? 'res P' : 'dim'}">${d > 0 ? '+' : ''}${f2.format(d)}</span>`; } },
      ], camp.righe.slice().sort((a, b) => b.mediaFp - a.mediaFp), { id: 'medie' })}
    </div>
  </div>

  <h3 style="margin:1.25rem 0 0.5rem">Cammino in classifica</h3>
  ${table([
    { key: 'pos', label: '#', l: true, cls: 'pos', dec: 0 },
    { key: 'nome', label: 'Squadra', l: true, sticky: true, html: (r) => teamCell(r.nome, r.allenatore) },
    { key: 'migliore', label: 'Posizione migliore', dec: 0 },
    { key: 'peggiore', label: 'Posizione peggiore', dec: 0 },
    { key: 'alComando', label: 'Giornate al 1º posto', dec: 0 },
    { key: 'inZonaUltima', label: 'Giornate all’ultimo posto', dec: 0 },
  ], cammino, { id: 'cammino' })}

  <div class="grid" style="margin-top:1.25rem">
    <div class="panel panel--flush"><h3>I 10 migliori punteggi</h3>${perf(st.topPunteggi, 'top')}</div>
    <div class="panel panel--flush"><h3>I 10 peggiori punteggi</h3>${perf(st.flopPunteggi, 'flop')}</div>
  </div>

  <h3 style="margin:1.25rem 0 0.5rem">Risultati più larghi</h3>
  ${table([
    { key: 'gio', label: 'G.', l: true, dec: 0 },
    { key: 'casa', label: 'Casa', l: true, sticky: true, html: (r) => `<b>${h(r.casa)}</b> <span class="dim" title="fantapunti">${f1.format(r.fpCasa)}</span>` },
    { key: 'ris', label: 'Risultato', sortable: false, html: (r) => `<b>${r.golCasa}–${r.golOspite}</b>` },
    { key: 'ospite', label: 'Ospite', l: true, html: (r) => `<b>${h(r.ospite)}</b> <span class="dim" title="fantapunti">${f1.format(r.fpOspite)}</span>` },
    { key: 'scarto', label: 'Scarto', get: (r) => Math.abs(r.golCasa - r.golOspite), dec: 0 },
  ], s.statistiche.risultatiLarghi, { id: 'larghi' })}`;
}

/* ---------------------------------------------------------------- partita */

const RUOLO_LETTERA = { 1: 'P', 2: 'D', 3: 'C', 4: 'A', 5: 'P', 6: 'D', 7: 'C', 8: 'A' };

const maiuscolo = (t) => t === t.toLocaleUpperCase('it') && /[A-ZÀ-Þ]/.test(t);

/** "NICOLUSSI CAVIGLIA Hans" → "Nicolussi Caviglia H.", per stringere la tabella. */
function nomeBreve(raw) {
  const tok = String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!tok.length) return '';
  // Nei backup il cognome è in maiuscolo e viene prima: è quello il confine.
  let i = 0;
  while (i < tok.length && maiuscolo(tok[i])) i++;
  if (i === 0) return String(raw); // formato inatteso: meglio lasciarlo intero
  const cap = (w) => w.toLocaleLowerCase('it')
    .replace(/(^|['’-])([a-zà-ÿ])/g, (_, sep, c) => sep + c.toLocaleUpperCase('it'));
  const nomi = tok.slice(i);
  return tok.slice(0, i).map(cap).join(' ') + (nomi.length ? ` ${nomi[0][0].toLocaleUpperCase('it')}.` : '');
}

/** Cella del nome giocatore: abbreviata, con il nome intero nel titolo. */
function cellaNome(nome) {
  // Alcuni tabellini portano un id al posto del nome: il giocatore non è più in
  // archivio. Meglio dirlo che mostrare "-1".
  if (/^-?\d+$/.test(String(nome).trim())) {
    return '<span class="dim" title="Giocatore non presente nell’archivio di questo backup">sconosciuto</span>';
  }
  const breve = nomeBreve(nome);
  return `<b${breve !== nome ? ` title="${h(nome)}"` : ''}>${h(breve)}</b>`;
}

async function loadTabellini(seasonId, gio) {
  const k = `${seasonId}-${gio}`;
  if (state.tabellini.has(k)) return state.tabellini.get(k);
  const r = await fetch(`${DATA}tabellini/${encodeURIComponent(seasonId)}-${gio}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`tabellino della ${gio}ª giornata non disponibile (HTTP ${r.status})`);
  const j = await r.json();
  state.tabellini.set(k, j);
  return j;
}

async function viewPartita(s) {
  const id = Number(state.params.get('i'));
  const m = s.calendario.find((x) => x.id === id);
  if (!m) return emptyState('Partita non trovata', 'Il collegamento non corrisponde a nessun incontro di questa stagione.');

  const tornaA = `#/${encodeURIComponent(s.id)}/calendario?c=${m.compId}&gio=${m.gio}`;
  const intestazione = `
  <div class="viewhead">
    <div>
      <h2>${h(m.casa)} ${m.giocata ? `${m.golCasa}–${m.golOspite}` : '–'} ${h(m.ospite)}</h2>
      <p>${h(m.comp)}${m.girone && !/unico/i.test(m.girone) ? ` · ${h(m.girone)}` : ''} · ${h(gLabel(m.label) || m.gio + 'ª')} giornata · Serie A ${m.gio}ª</p>
    </div>
    <a class="tab" href="${tornaA}" style="border:0">‹ torna al calendario</a>
  </div>`;

  let righe;
  try {
    righe = (await loadTabellini(s.id, m.gio)).filter((t) => t.incontroId === id);
  } catch (err) {
    return intestazione + emptyState('Tabellino non disponibile', err.message);
  }
  if (!righe.length) return intestazione + emptyState('Tabellino non disponibile', 'Questo incontro non ha un tabellino nel backup.');

  const perSquadra = (sqId) => righe.find((t) => t.squadraId === sqId);
  const blocchi = [
    { t: perSquadra(m.casaId), nome: m.casa, dove: 'Casa', fp: m.fpCasa, punti: m.fpBaseCasa, gol: m.golCasa },
    { t: perSquadra(m.ospiteId), nome: m.ospite, dove: 'Fuori', fp: m.fpOspite, punti: m.fpBaseOspite, gol: m.golOspite },
  ].filter((b) => b.t);

  return intestazione + `<div class="grid grid--2">${blocchi.map(bloccoSquadra).join('')}</div>`;
}

function bloccoSquadra(b) {
  const t = b.t;
  const titolari = t.giocatori.filter((g) => g.conta);
  const altri = t.giocatori.filter((g) => !g.conta);

  const cols = [
    {
      key: 'ruolo', label: '', l: true, sortable: false,
      html: (g) => {
        const r = Math.abs(g.ruolo);
        const l = RUOLO_LETTERA[r] ?? '·';
        const entrato = r >= 5 && r <= 8;
        return `<span class="chip chip--role" title="${entrato ? 'dalla panchina' : 'titolare'}">${l}${entrato ? '<span aria-hidden="true">↑</span>' : ''}</span>`;
      },
    },
    { key: 'nome', label: 'Giocatore', l: true, sticky: true, html: (g) => cellaNome(g.nome) },
    { key: 'serieA', label: 'Squadra', l: true, html: (g) => (/^\{/.test(g.serieA) ? `<span class="dim">${h(g.serieA.replace(/[{}]/g, '').toLowerCase())}</span>` : h(g.serieA)) },
    { key: 'voto', label: 'Voto', html: (g) => (g.voto == null ? '<span class="dim">sv</span>' : f1.format(g.voto)) },
    {
      key: 'modif', label: 'Bonus', title: 'Bonus e malus del giocatore',
      html: (g) => {
        if (g.modif == null) return '<span class="dim">—</span>';
        if (g.modif === 0) return '<span class="dim">0</span>';
        return `<span class="${g.modif > 0 ? 'res V' : 'res P'}">${g.modif > 0 ? '+' : ''}${f1.format(g.modif)}</span>`;
      },
    },
    { key: 'fantavoto', label: 'Fantavoto', cls: 'strong', html: (g) => (g.fantavoto == null ? '<span class="dim">sv</span>' : f1.format(g.fantavoto)) },
  ];

  const somma = titolari.reduce((a, g) => a + (g.fantavoto ?? 0), 0);
  const voci = [
    ...(t.fattoreCampo ? [{ nome: 'Fattore campo', v: t.fattoreCampo }] : []),
    ...t.modificatori.filter((x) => x.v !== 0),
  ];

  return `
  <div class="panel panel--flush">
    <div class="rowhead">${h(b.nome)} <span>${h(b.dove)} · ${b.gol} gol${!t.senzaVoti && !t.ricostruito ? ' · undici non ricostruiti' : ''}</span></div>
    ${t.senzaVoti
      ? `<div class="empty"><b>Voti non presenti nel backup</b>Di questa partita restano solo i totali di squadra.</div>`
      : `${table(cols, titolari.length ? titolari : t.giocatori, { id: `part-${t.squadraId}-a` })}
         ${titolari.length && altri.length ? `
           <details>
             <summary>Panchina e non utilizzati · ${altri.length}</summary>
             ${table(cols, altri, { id: `part-${t.squadraId}-b` })}
           </details>` : ''}`}
    <dl class="deflist" style="padding:0.75rem 1rem; border-top:1px solid var(--line)">
      <dt>Parziale <span class="dim">senza modificatore</span></dt><dd>${n(t.parziale, 1)}</dd>
      ${voci.map((x) => `<dt>${h(x.nome)}</dt><dd class="${x.v > 0 ? 'res V' : 'res P'}">${x.v > 0 ? '+' : ''}${f1.format(x.v)}</dd>`).join('')}
      <dt class="strong">Totale fanta</dt><dd class="strong">${n(t.totale, 1)}</dd>
      <dt>Gol</dt><dd class="strong">${t.gol}</dd>
      ${t.rigori ? `<dt>Calci di rigore</dt><dd class="strong">${t.rigori.gol}</dd>` : ''}
    </dl>
    ${t.rigori ? `<p class="rigoristi">Rigoristi: ${h(t.rigori.lista.map((nome, i) => `${nomeBreve(nome)} (${t.rigori.voti[i] ?? 'sv'})`).join(', '))}</p>` : ''}
  </div>`;
}

/* --------------------------------------------------------------- palmares */

function viewPalmares() {
  const idx = state.index;
  const p = idx.palmares ?? { competizioni: [], righe: [] };
  if (!p.righe.length) return emptyState('Palmarès vuoto', 'Nessun titolo nelle stagioni in archivio.');

  // Gli anni pre-archivio sono numeri secchi (2013) contro le annate (2013/14):
  // già distinguibili, e resi più tenui perché vengono dall'albo interno.
  const anniHtml = (v) => (v ?? [])
    .map((x) => (x.preArchivio ? `<span class="dim" title="prima dell'archivio, come ${h(x.come)}">${h(x.anno)}</span>` : h(x.anno)))
    .join(', ');
  const anni = (v) => (v ?? []).map((x) => x.anno).join(', ');
  const cols = [
    { key: 'rank', label: '#', l: true, cls: 'pos', sortable: false, html: (r, i) => String(i + 1) },
    {
      key: 'nome', label: 'Squadra', l: true, sticky: true,
      html: (r) => `<span class="teamcell"><b>${h(r.nome)}</b>${r.exNomi?.length ? ` <small class="hide-sm">già ${h(r.exNomi.join(', '))}</small>` : ''}</span>`,
    },
    {
      key: 'totale', label: 'Titoli', title: 'Totale trofei vinti', cls: 'strong',
      html: (r) => (r.totale ? `<span class="chip chip--gold">${r.totale}</span>` : '<span class="dim">0</span>'),
    },
    ...p.competizioni.map((c) => ({
      key: c, label: c.replace(/\s*Jolly$/, ''), title: c, cls: 'sep',
      get: (r) => (r.per[c]?.length ?? 0),
      html: (r) => {
        const v = r.per[c];
        if (!v?.length) return '<span class="dim">·</span>';
        return `<b title="${h(anni(v))}">${v.length}</b> <span class="hide-sm">${anniHtml(v)}</span>`;
      },
    })),
    { key: 'stagioni', label: 'Stagioni', title: 'Stagioni di campionato disputate', dec: 0, cls: 'sep' },
    {
      key: 'resa', label: 'Titoli per stagione', title: 'Trofei vinti diviso stagioni disputate',
      get: (r) => (r.stagioni ? +(r.totale / r.stagioni).toFixed(3) : null),
      html: (r) => (r.stagioni ? f2.format(r.totale / r.stagioni) : '<span class="dim">—</span>'),
    },
  ];

  // I titoli pre-archivio sono già dentro la tabella qui sopra, sotto il nome
  // della squadra di oggi: una seconda tabella separata non serve più.
  const st = null;
  const storicoCols = st?.vittorie?.length ? [
    { key: 'rank', label: '#', l: true, cls: 'pos', sortable: false, html: (r, i) => String(i + 1) },
    { key: 'squadra', label: 'Squadra dell’epoca', l: true, sticky: true, html: (r) => `<b>${h(r.squadra)}</b>` },
    {
      key: 'franchigia', label: 'Oggi', l: true,
      html: (r) => (r.franchigia
        ? (r.franchigia === r.squadra ? '<span class="dim">stesso nome</span>' : h(r.franchigia))
        : '<span class="dim">non più in lega</span>'),
    },
    { key: 'totale', label: 'Titoli', cls: 'strong', html: (r) => `<span class="chip chip--gold">${r.totale}</span>` },
    ...st.competizioni.map((c) => ({
      key: 'st-' + c, label: c, title: c, cls: 'sep',
      get: (r) => (r.per[c]?.length ?? 0),
      html: (r) => {
        const v = r.per[c];
        if (!v?.length) return '<span class="dim">·</span>';
        return `<b>${v.length}</b> <span class="dim hide-sm">${h(v.map((x) => x.anno).join(', '))}</span>`;
      },
    })),
  ] : null;

  return `
  <div class="viewhead">
    <div>
      <h2>Palmarès</h2>
      <p>Trofei vinti da ogni squadra: le ${idx.stagioni.length} stagioni in archivio${idx.stagioni.length ? ` (${h(idx.stagioni[idx.stagioni.length - 1].anno)} → ${h(idx.stagioni[0].anno)})` : ''}, l'era precedente dall'albo interno ai backup e le coppe europee inter-lega</p>
    </div>
  </div>
  ${table(cols, p.righe, { id: 'palmares', rowClass: (r) => (r.totale ? '' : 'dim') })}

  ${storicoCols ? `
    <h3 style="margin:1.5rem 0 0.5rem">Prima dell'archivio${st.finoAl ? ` · fino al ${st.finoAl}` : ''}</h3>
    ${table(storicoCols, st.vittorie, { id: 'palmares-storico' })}` : ''}`;
}

/* ------------------------------------------------------------ franchigie */

function viewFranchigie() {
  const c = state.index.continuita;
  if (!c?.catene?.length) return emptyState('Ricostruzione non disponibile', 'Rigenera i dati con node tools/build.mjs.');

  const prima = c.stagioni[0], ultima = c.stagioni[c.stagioni.length - 1];

  const catCols = [
    { key: 'nome', label: 'Franchigia', l: true, sticky: true, html: (r) => `<b>${h(r.nome)}</b>` },
    { key: 'stagioni', label: 'Stagioni', dec: 0, cls: 'strong' },
    { key: 'dal', label: 'Dal', l: true },
    { key: 'nomi', label: 'Nomi noti', title: 'Per il 2009-2014 l’albo conserva un solo nome per squadra: i nomi di quegli anni possono essere incompleti', l: true, sortable: false, get: (r) => r.exNomi.length, html: (r) => (r.exNomi.length ? h(r.exNomi.join(' → ') + ' → ') + `<b>${h(r.nome)}</b>` : '<span class="dim">un solo nome</span>') },
    { key: 'passaggi', label: 'Passaggi', title: 'Volte in cui la squadra è passata a nuovi presidenti', get: (r) => r.tappe.filter((t) => t.passaggio).length, dec: 0 },
    { key: 'presidenti', label: 'Presidenti', l: true, sortable: false, get: (r) => r.presidenti.length, html: (r) => `<span class="dim">${h(r.presidenti.join(', '))}</span>` },
  ];

  const DA_ALBO = 'Nome registrato nell’albo d’oro, che per il 2009-2014 conserva un solo nome per squadra: eventuali cambi di nome di quegli anni non sono nei dati';

  const tappeTabella = (cat) => table([
    { key: 'etichetta', label: 'Stagione', l: true, sticky: true },
    {
      key: 'nome', label: 'Nome', l: true,
      html: (t, i) => {
        const prec = cat.tappe[i - 1];
        // Nel passaggio di mano il nome cambia quasi sempre: una sola etichetta,
        // quella che conta. E un cambio rispetto a un nome dell'albo è datato
        // "entro" la stagione, non "in" questa stagione.
        const cambio = !t.passaggio && prec && prec.nome !== t.nome
          ? (prec.fonte === 'albo'
            ? '<span class="chip" title="Il nome precedente viene dall’albo: il cambio è avvenuto entro questa stagione, non necessariamente qui">nome cambiato entro qui</span> '
            : '<span class="chip chip--brand">nuovo nome</span> ')
          : '';
        return `${cambio}${t.fonte === 'albo'
          ? `<b class="dim" title="${h(DA_ALBO)}">${h(t.nome)}</b>`
          : `<b>${h(t.nome)}</b>`}`;
      },
    },
    { key: 'allenatore', label: 'Presidenti', l: true },
    { key: 'evento', label: '', l: true, sortable: false, html: (t) => (t.passaggio ? '<span class="chip chip--gold">passata di mano</span>' : (t.fonte === 'albo' ? `<span class="dim" title="${h(DA_ALBO)}">dall’albo</span>` : '')) },
  ], cat.tappe, { id: `tappe-${cat.nome}` });

  const passCols = [
    { key: 'annata', label: 'Stagione', l: true, sticky: true, html: (p) => `${h(p.annata)}${p.dataIncerta ? ' <span class="dim" title="Il nome precedente viene dall’albo, che ne conserva uno solo per il 2009-2014: il cambio è avvenuto entro questa stagione">o prima</span>' : ''}` },
    {
      key: 'tipo', label: '', l: true,
      html: (p) => `<span class="chip ${p.tipo === 'passaggio' ? 'chip--gold' : 'chip--brand'}">${p.tipo === 'passaggio' ? 'passaggio di mano' : 'nuovo nome'}</span>`,
    },
    { key: 'da', label: 'Prima', l: true, html: (p) => `<b>${h(p.da)}</b> <span class="dim">${h(p.daPresidenti ?? '')}</span>` },
    { key: 'a', label: 'Dopo', l: true, html: (p) => `<b>${h(p.a)}</b> <span class="dim">${h(p.aPresidenti ?? '')}</span>` },
  ];

  const presCols = [
    { key: 'nome', label: 'Presidente', l: true, sticky: true, html: (p) => `<b style="text-transform:capitalize">${h(p.nome)}</b>` },
    { key: 'stagioni', label: 'Stagioni', dec: 0, cls: 'strong' },
    { key: 'dal', label: 'Dal', l: true },
    { key: 'al', label: 'Al', l: true, html: (p) => (p.attivo ? '<span class="res V">in corso</span>' : h(p.al)) },
    { key: 'squadre', label: 'Squadre', l: true, sortable: false, get: (p) => p.squadre.length, html: (p) => h(p.squadre.join(' → ')) },
  ];

  return `
  <div class="viewhead">
    <div>
      <h2>Franchigie e presidenti</h2>
      <p>${c.catene.length} squadre ricostruite su ${c.stagioni.length} stagioni, dal ${h(prima.etichetta)} al ${h(ultima.etichetta)} · ${c.passaggi.filter((p) => p.tipo === 'rinomina').length} cambi di nome, ${c.passaggi.filter((p) => p.tipo === 'passaggio').length} passaggi di mano${c.buchi.length ? ` · manca il ${h(c.buchi.map((b) => `${b.da}→${b.a}`).join(', '))}` : ''}
      <br><span class="dim">Fino al ${h(c.stagioni.filter((s) => s.fonte === 'albo').slice(-1)[0]?.etichetta ?? '')} i nomi vengono dall'albo d'oro, che ne conserva uno solo per squadra: i presidenti sono per stagione, i nomi no.</span></p>
    </div>
  </div>
  ${table(catCols, c.catene, { id: 'catene' })}

  <h3 style="margin:1.5rem 0 0.5rem">Chi è rimasto e chi ha dato via la squadra</h3>
  ${table(passCols, c.passaggi.filter((p) => p.tipo === 'rinomina' || p.tipo === 'passaggio'), { id: 'passaggi' })}

  <h3 style="margin:1.5rem 0 0.5rem">Storia di ogni squadra</h3>
  <div class="grid grid--2">
    ${c.catene.map((cat) => `
      <details class="panel panel--flush">
        <summary>${h(cat.nome)} <span class="dim">· ${cat.stagioni} stagioni${cat.exNomi.length ? ` · ${cat.exNomi.length} nomi precedenti` : ''}</span></summary>
        ${tappeTabella(cat)}
      </details>`).join('')}
  </div>

  <h3 style="margin:1.5rem 0 0.5rem">Presidenti</h3>
  ${table(presCols, c.presidenti, { id: 'presidenti' })}`;
}

/* ------------------------------------------- rose sulla nuova piattaforma */

// Le rose dell'ultima stagione FCM trasposte sul listone Fantacalcio.it, per
// vedere ruoli e quotazioni di ogni giocatore sulla piattaforma nuova. I dati
// stanno in docs/rose-fantagazz.json, generato da ruoli/genera-rose-fantagazz.py:
// la fonte sono i file di ruoli/, non i backup, quindi vive fuori da docs/data/
// (che il build svuota a ogni run).
async function loadRoseFg() {
  if (state.roseFg) return state.roseFg;
  const r = await fetch('rose-fantagazz.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`rose-fantagazz.json non raggiungibile (HTTP ${r.status})`);
  state.roseFg = await r.json();
  return state.roseFg;
}

async function viewRoseFg() {
  const dati = await loadRoseFg();
  const sqNome = state.params.get('sq') || dati.squadre[0].nome;
  const team = dati.squadre.find((s) => s.nome === sqNome) ?? dati.squadre[0];
  const q = (state.params.get('q') ?? '').toLowerCase();
  const filtered = q
    ? team.giocatori.filter((g) => g.nome.toLowerCase().includes(q) || (g.nomeFg ?? '').toLowerCase().includes(q) || (g.squadra ?? '').toLowerCase().includes(q))
    : team.giocatori;

  const cambi = team.giocatori.filter((g) => g.r && g.r !== g.ruoloFcm).length;
  const nonQuotati = team.giocatori.filter((g) => !g.r).length;
  // Regole della migrazione: si porta un giocatore nel 2026/27 rinnovandogli il
  // contratto (1 vincolo per ruolo + 1 opzione in tutto), ma solo se è a listino
  // e il contratto è in scadenza. Chi ha più di un anno resta senza usare nulla.
  // I portieri sono fuori dai rinnovi e non compaiono proprio (esclusi dal JSON).
  const vincolabile = (g) => Boolean(g.r) && g.anni === 1;
  const vincolabili = team.giocatori.filter(vincolabile).length;
  const sottoContratto = team.giocatori.filter((g) => g.r && g.anni > 1).length;

  // Il gruppo è il ruolo sul listone nuovo — è con quello che si giocherà — e
  // chi arriva da un ruolo diverso lo dichiara sulla riga ("prima A"). Chi non
  // è a listino non ha un ruolo nuovo: resta nel gruppo del suo ruolo FCM.
  const gruppi = ['D', 'C', 'A'].map((ruolo) => ({
    ruolo, players: filtered.filter((g) => (g.r ?? g.ruoloFcm) === ruolo),
  })).filter((g) => g.players.length);

  const cols = [
    {
      key: 'r', label: '', l: true, sortable: false,
      html: (g) => `<span class="chip chip--role">${h(g.r ?? g.ruoloFcm)}</span>${g.r && g.r !== g.ruoloFcm ? ` <span class="chip chip--brand" title="Su FCM era tra i ${(RUOLI[g.ruoloFcm] ?? g.ruoloFcm).toLowerCase()}">prima ${h(g.ruoloFcm)}</span>` : ''}`,
    },
    {
      key: 'nome', label: 'Giocatore', l: true, sticky: true,
      // Barrato = non più a listino: resta in elenco, ma è dichiarato cancellato.
      html: (g) => (g.r ? cellaNome(g.nome) : `<s title="Non è sul listone Fantacalcio.it 2026/27">${cellaNome(g.nome)}</s>`),
    },
    {
      key: 'squadra', label: 'Squadra', l: true,
      html: (g) => (g.r
        ? `${h(g.squadra)}${g.nota ? ` <span class="dim" title="${h(g.nota === 'cambio squadra' ? 'ha cambiato squadra rispetto alla lista FCM' : 'abbinamento dei nomi col listone da verificare: ' + g.nota)}">*</span>` : ''}`
        : `<span class="dim">${h(g.squadra)}</span>`),
    },
    { key: 'costo', label: 'Costo', title: 'Crediti pagati su FCM', dec: 0, cls: 'sep' },
    { key: 'anni', label: 'Contratto', title: 'Anni di contratto rimanenti', dec: 0, hide: true },
    {
      key: 'rinnovo', label: 'Rinnovo', title: 'Chi si può portare nel 2026/27: 1 vincolo per ruolo più 1 opzione in tutto, solo su giocatori a listino col contratto in scadenza',
      l: true, cls: 'sep', get: (g) => (!g.r ? 2 : g.anni > 1 ? 1 : 0),
      html: (g) => (!g.r
        ? `<span class="res P" title="${g.anni > 1 ? 'Il contratto sarebbe ancora valido, ma il giocatore non è sul listone 2026/27' : 'Non è sul listone 2026/27: non si può vincolare né opzionare'}">non a listino</span>`
        : g.anni > 1
          ? `<span class="res P" title="Contratto ancora in corso (${g.anni} anni): resta in rosa senza usare vincolo né opzione, ma non è più vincolabile né opzionabile">sotto contratto</span>`
          : '<span class="res V" title="Contratto in scadenza: si può tenere con un vincolo di ruolo o con l’opzione">vincolabile</span>'),
    },
  ];

  return `
  <div class="toolbar">
    <div class="field">
      <label for="rosa-select">Squadra</label>
      <select id="rosa-select">
        ${dati.squadre.map((s) => `<option value="${h(s.nome)}"${s.nome === team.nome ? ' selected' : ''}>${h(s.nome)}</option>`).join('')}
      </select>
    </div>
    <input type="search" id="rosa-q" placeholder="Cerca giocatore o squadra…" value="${h(state.params.get('q') ?? '')}" aria-label="Cerca nella rosa">
  </div>

  <div class="viewhead">
    <div>
      <h2>${h(team.nome)}</h2>
      <p>${h(team.presidente)} · la rosa a fine stagione sul listone Fantacalcio.it ${h(dati.stagione)}, senza i portieri (fuori dai rinnovi) · <b>${vincolabili} vincolabili</b>${
        sottoContratto ? ` · ${sottoContratto} già sotto contratto` : ''} · ${
        cambi ? `<b>${cambi} cambi${cambi === 1 ? 'o' : ''} di ruolo</b>` : 'nessun cambio di ruolo'}${
        nonQuotati ? ` · ${nonQuotati} giocator${nonQuotati === 1 ? 'e' : 'i'} non più a listino` : ''}</p>
    </div>
  </div>

  <div class="legenda">
    <span class="res V">vincolabile</span>
    <span class="chip chip--loss">contratto in corso · non vincolabile</span>
    <span class="chip chip--loss"><s>rimosso dal listone</s></span>
    <span class="chip chip--gold">cambio di ruolo</span>
  </div>

  ${filtered.length ? gruppi.map((g) => `
    <div class="panel panel--flush" style="margin-bottom:0.75rem">
      <div class="rowhead">${RUOLI[g.ruolo]}<span>${g.players.length}${
        g.players.some(vincolabile) ? ` · ${g.players.filter(vincolabile).length} vincolabili` : ''}</span></div>
      ${table(cols, g.players, {
        id: `rosefg-${g.ruolo}`,
        // Rosso = non vincolabile (rimosso dal listone o con contratto in corso).
        rowClass: (p) => (!p.r || p.anni > 1 ? 'z-blocco' : p.r !== p.ruoloFcm ? 'z-cambio' : ''),
      })}
    </div>`).join('') : emptyState('Nessun risultato', `Nessun giocatore corrisponde a “${state.params.get('q')}”.`)}`;
}

/* ------------------------------------------------- capitale sociale (soldi) */

// I fantamilioni con cui ogni squadra parte l'anno: 260 dalla lega, più quello
// che non ha speso, più i premi dei piazzamenti dell'anno prima. Sta in
// docs/finanze.json — generato da tools/genera-finanze.mjs — e non in
// docs/data/, che il build svuota a ogni run.
async function loadFinanze() {
  if (state.finanze) return state.finanze;
  const r = await fetch('finanze.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`finanze.json non raggiungibile (HTTP ${r.status})`);
  state.finanze = await r.json();
  return state.finanze;
}

const mln = (v) => `${f0.format(v)} <span class="dim">mln</span>`;

async function viewFinanze() {
  const dati = await loadFinanze();
  const anno = state.params.get('a');
  const st = dati.stagioni.find((x) => x.finanzia === anno) ?? dati.stagioni[0];
  const inSospeso = st.sospesi.reduce((a, s) => a + s.mln, 0);
  const d = st.divario ?? {};

  // Tabella non ordinabile, in ordine alfabetico: qui non c'è una classifica da
  // leggere, c'è il capitale di ognuno da spuntare. Ordinarla per totale
  // suggerirebbe una gara che non esiste, e il numero di riga sarebbe un rango
  // finto — infatti non c'è nemmeno la colonna '#'.
  const cols = [
    { key: 'nome', label: 'Squadra', l: true, sticky: true, sortable: false, html: (q) => teamCell(q.nome, q.presidente) },
    { key: 'base', label: 'Lega', title: `Quota uguale per tutti, data dalla lega a inizio stagione`, dec: 0, sortable: false, get: () => st.base },
    {
      key: 'riporto', sortable: false,
      label: 'Riporto',
      title: `Capitale non speso nel ${st.stagione}${st.limiti.riportoMax ? `, fino a un massimo di ${st.limiti.riportoMax} mln da regolamento` : ''}`,
      // Il taglio non si nasconde: accanto al riporto resta scritto il residuo
      // vero e quanto se n'è perso.
      html: (q) => (q.riportoPerso
        ? `${f0.format(q.riporto)} <small class="dim" title="Credito residuo a fine mercato ${f0.format(q.residuo)}: oltre il tetto di ${f0.format(st.limiti.riportoMax)} mln il capitale non si riporta">da ${f0.format(q.residuo)}, −${f0.format(q.riportoPerso)}</small>`
        : n(q.riporto, 0)),
    },
    { key: 'premi', label: 'Premi', title: `Ricavi dei piazzamenti ${st.stagione}, incassati adesso`, dec: 0, sortable: false, html: (q) => (q.premi ? `<span class="res V">+${f0.format(q.premi)}</span>` : '<span class="dim">0</span>') },
    { key: 'totale', label: 'Capitale', title: `Fantamilioni disponibili per il mercato ${st.finanzia}`, dec: 0, sortable: false, cls: 'sep strong' },
    {
      key: 'voci', label: 'Da dove', l: true, cls: 'sep', sortable: false, hide: true,
      html: (q) => (q.voci.length
        ? q.voci.map((v) => `<span class="chip" title="${h(v.premio)}, ${v.pos}° posto">${h(v.premio)} ${v.pos}° <b>+${f0.format(v.mln)}</b></span>`).join(' ')
        : '<span class="dim">nessun premio</span>'),
    },
  ];

  // Un pannello per premio: il documento dei piazzamenti, reso leggibile.
  // Un posto può essere vuoto in due modi diversi, e la differenza conta: la
  // coppa vinta dall'altra lega è assegnata (i soldi non entrano qui), il premio
  // ancora da compilare è in sospeso.
  const posto = (p) => {
    const chi = p.squadra
      ? `<b>${h(p.squadra)}</b>`
      : p.altraLega
        ? `<span class="dim">${h(p.altraLega)} <small>Zibelliga</small></span>`
        : p.sospeso
          ? '<span class="chip chip--brand">da definire</span>'
          : '<span class="dim">nessuno</span>';
    const info = p.dettaglio || (p.valore != null ? `${p.valoreCome} ${f2.format(p.valore)}` : '');
    return `<dt>${p.pos}° ${chi}${info ? ` <small class="dim">${h(info)}</small>` : ''}</dt>
      <dd class="${p.squadra ? '' : 'dim'}">${mln(p.mln)}</dd>`;
  };

  return `
  ${dati.stagioni.length > 1 ? `<div class="toolbar">${segmented(dati.stagioni.map((x) => ({
    id: x.finanzia, label: x.finanzia, active: x === st,
  })), 'a')}</div>` : ''}

  <div class="viewhead">
    <div>
      <h2>Fantamilioni iniziali ${h(st.finanzia)}</h2>
      <p>${f0.format(st.base)} dalla lega, più il capitale non speso nel ${h(st.stagione)}${
        st.limiti.riportoMax ? ` fino a ${f0.format(st.limiti.riportoMax)} mln` : ''}, più i ricavi dei piazzamenti${
        inSospeso ? ` · <b>${f0.format(inSospeso)} mln ancora in sospeso</b>` : ''}</p>
    </div>
  </div>
  ${table(cols, st.squadre, { id: 'capitale' })}

  ${st.sospesi.length || d.limite != null ? `<div class="legenda" style="margin-top:0.75rem">
    ${d.limite == null ? '' : `<span class="chip ${d.rispettato ? '' : 'chip--loss'}" title="${
      d.rispettato
        ? `Da regolamento fra la più ricca e la più povera non possono passare più di ${f0.format(d.limite)} mln: il limite è rispettato`
        : `Da regolamento il divario non può superare ${f0.format(d.limite)} mln: come rientrare lo decide la lega`}">divario ${
      f0.format(d.valore)}/${f0.format(d.limite)} mln · ${h(d.ricca.nome)} ${f0.format(d.ricca.totale)} − ${h(d.povera.nome)} ${f0.format(d.povera.totale)}</span>`}
    ${st.sospesi.map((s) => `<span class="chip chip--brand" title="${h(s.motivo)}">${h(s.premio)} ${s.posizioni.map((p) => `${p}°`).join(', ')} · ${f0.format(s.mln)} mln da assegnare</span>`).join('')}
  </div>` : ''}

  <h3 style="margin:1.5rem 0 0.5rem">Piazzamenti e fantamilioni vinti ${h(st.stagione)}
    <span class="dim" style="font-weight:450; font-size:var(--step--1)">· si incassano all'inizio del ${h(st.finanzia)}</span></h3>
  <div class="grid">
    ${st.perCompetizione.map((c) => `
      <div class="panel"${c.come ? ` title="${h(c.come)}${c.nota ? ` — ${c.nota}` : ''}"` : ''}>
        <h3>${h(c.premio)}</h3>
        <dl class="deflist">${c.posti.map(posto).join('')}</dl>
      </div>`).join('')}
  </div>

  ${st.nonDisputate.length ? `<p class="dim" style="margin-top:0.75rem; font-size:var(--step--1)">${
    st.nonDisputate.map((x) => `${h(x.premio)}: ${h(x.motivo)}`).join(' · ')}</p>` : ''}`;
}

/* --------------------------------------------------------- top manager */

// Quanti fantapunti ogni allenatore ha lasciato in panchina. Sta in
// docs/top-manager.json — generato da tools/top-manager.mjs — e non in
// docs/data/, che il build svuota a ogni run.
async function loadTopManager() {
  if (state.topManager) return state.topManager;
  const r = await fetch('top-manager.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`top-manager.json non raggiungibile (HTTP ${r.status})`);
  state.topManager = await r.json();
  return state.topManager;
}

async function viewTopManager() {
  const dati = await loadTopManager();
  const scelta = state.params.get('a') ?? dati.stagioni[0]?.anno;
  const allTime = scelta === 'all-time';
  const st = dati.stagioni.find((x) => x.anno === scelta) ?? dati.stagioni[0];

  // La colonna che decide è lo scarto per voto; le altre servono a capirla, quindi
  // stanno sotto un'intestazione di gruppo e spariscono in mobile.
  const comuni = [
    { key: 'pos', label: '#', sortable: false, cls: 'dim' },
    { key: 'squadra', label: 'Squadra', l: true, sticky: true, html: (r) => teamCell(r.squadra, r.presidente) },
  ];
  const cols = allTime
    ? [...comuni,
      { key: 'stagioni', label: 'Stagioni', dec: 0, hide: true },
      { key: 'vittorie', label: 'Vinte', title: 'Stagioni chiuse al primo posto di questa classifica', dec: 0 },
      { key: 'partite', label: 'Partite', dec: 0, hide: true, group: 'Totali' },
      { key: 'scarto', label: 'Punti persi', title: 'Somma di tutti gli scarti', dec: 1, group: 'Totali' },
      { key: 'voti', label: 'Voti', title: 'Somma dei giocatori a voto', dec: 0, hide: true, group: 'Totali' },
      { key: 'scartoPerVoto', label: 'Per voto', title: 'Punti persi per ogni giocatore a voto che aveva in rosa: più basso è meglio', dec: 3, cls: 'sep strong' }]
    : [...comuni,
      { key: 'partite', label: 'Partite', dec: 0, hide: true },
      { key: 'realizzati', label: 'Realizzati', title: 'Fantapunti fatti dagli undici che hanno contato, senza modificatori', dec: 1, hide: true, group: 'Totali · senza modificatore' },
      { key: 'potenziali', label: 'Potenziali', title: 'Fantapunti del miglior undici che la rosa a voto permetteva', dec: 1, hide: true, group: 'Totali · senza modificatore' },
      { key: 'scarto', label: 'Punti persi', title: 'Differenza fra potenziali e realizzati, sommata su tutte le giornate', dec: 1, group: 'Totali · senza modificatore' },
      { key: 'voti', label: 'Voti', title: 'Giocatori della rosa che hanno preso voto, sommati su tutte le giornate', dec: 0, hide: true },
      { key: 'scartoPerVoto', label: 'Per voto', title: 'Punti persi per ogni giocatore a voto che aveva in rosa: più basso è meglio', dec: 3, cls: 'sep strong' }];

  const righe = allTime ? dati.allTime : st.classifica;

  // Le due giornate estreme della stagione: la formazione perfetta e quella sbagliata.
  const estremo = (r, titolo, spiega) => `
    <div class="panel">
      <h3>${titolo}</h3>
      <dl class="deflist">
        <dt><b>${h(r.squadra)}</b> <small class="dim">${h(gLabel(r.label))} giornata</small></dt>
        <dd>${f3.format(r.scartoPerVoto)}</dd>
        <dt class="dim">${f1.format(r.realizzati)} fatti su ${f1.format(r.potenziali)} possibili${r.modulo ? ` · miglior undici ${h(r.modulo)}` : ''}</dt>
        <dd class="dim">${f1.format(r.scarto)} persi su ${r.voti} voti</dd>
      </dl>
      <p class="dim" style="font-size:var(--step--1); margin:0.25rem 0 0">${spiega}</p>
    </div>`;

  return `
  <div class="toolbar">${segmented([
    ...dati.stagioni.map((x) => ({ id: x.anno, label: x.anno, active: !allTime && x === st })),
    { id: 'all-time', label: 'All-time', active: allTime },
  ], 'a')}</div>

  <div class="viewhead">
    <div>
      <h2>Top Manager${allTime ? ' · all-time' : ` ${h(st.anno)}`}</h2>
      <p>Punti lasciati in panchina per ogni giocatore a voto che avevi in rosa: si confronta la
        formazione schierata col miglior undici che quella rosa permetteva quel giorno.
        Più basso è meglio.${allTime ? ' Per franchigia: chi prende una squadra ne eredita la storia.' : ''}</p>
    </div>
  </div>

  ${table(cols, righe, { id: allTime ? 'tm-alltime' : `tm-${st.id}` })}

  <div class="legenda" style="margin-top:0.75rem">
    ${allTime
      ? `<span class="chip" title="Il ricalcolo è validato contro i dati FMS del 2025/26: 325 potenziali su 326 righe confrontabili">${dati.stagioni.length} stagioni</span>`
      : `<span class="chip${st.fonte === 'dati FMS' ? ' chip--brand' : ''}" title="${st.fonte === 'dati FMS'
        ? `Numeri presi dal sito FMS. Sulle ${st.confronto.confrontabili} righe che partono dagli stessi voti il ricalcolo dall'archivio ne riproduce ${st.confronto.potenzialiUguali}`
        : 'Nessun dato FMS per questa stagione: numeri ricalcolati dai tabellini del backup'}">${h(st.fonte)}</span>
      <span class="chip" title="Giornate di campionato considerate">${st.giornate} giornate</span>`}
    <span class="chip" title="Le prime quattro incassano 8, 5, 3 e 1 mln all'inizio della stagione dopo">premio Miglior Fantamister</span>
  </div>

  ${allTime ? '' : `<div class="grid" style="margin-top:1rem">
    ${estremo(st.migliore, 'La giornata perfetta', 'Meno punti persi di tutti, in rapporto ai voti che aveva.')}
    ${estremo(st.peggiore, 'La giornata storta', 'La formazione più lontana da quella che poteva schierare.')}
  </div>`}`;
}

/* ------------------------------------------------------------------- albo */

function viewAlbo() {
  const idx = state.index;
  const st = idx.storico ?? {};
  const eu = idx.europee ?? { competizioni: [], righe: [] };
  // Le stagioni in archivio, poi quelle dell'era precedente ricavate dall'albo
  // interno ai backup: colonne unite, righe in continuità. Le coppe europee
  // (inter-lega, da coppe-europee.json) si fondono nelle righe per annata.
  const comps = [...new Set([
    ...idx.stagioni.flatMap((s) => (s.albo ?? []).map((a) => a.competizione)),
    ...(st.righe ?? []).flatMap((r) => Object.keys(r.per)),
    ...eu.competizioni,
  ])];

  const righeAlbo = [
    ...idx.stagioni.map((s) => ({
      anno: s.anno, stagione: s.stagione, id: s.id, pre: false,
      per: Object.fromEntries((s.albo ?? []).map((a) => [a.competizione, a])),
    })),
    ...(st.righe ?? []).map((r) => ({
      anno: String(r.anno), stagione: r.stagione, id: null, pre: true,
      per: Object.fromEntries(Object.entries(r.per).map(([c, v]) => [c, {
        vincitore: v.squadra,
        dettaglio: v.franchigia && v.franchigia !== v.squadra ? `oggi ${v.franchigia}` : (v.punti ? `${v.punti} pt` : ''),
        corretta: v.corretta,
      }])),
    })),
  ];

  // Coppe europee: nella riga dell'annata se esiste, altrimenti riga nuova
  // (es. 2025/26, vinta prima che la stagione entrasse in archivio).
  for (const r of eu.righe) {
    let riga = righeAlbo.find((x) => String(x.anno) === String(r.anno));
    if (!riga) {
      riga = { anno: r.anno, id: null, pre: false, per: {} };
      const inizio = Number(String(r.anno).slice(0, 4));
      const i = righeAlbo.findIndex((x) => Number(String(x.anno).slice(0, 4)) < inizio);
      if (i === -1) righeAlbo.push(riga); else righeAlbo.splice(i, 0, riga);
    }
    for (const [c, v] of Object.entries(r.per)) riga.per[c] = { vincitore: v.vincitore, dettaglio: v.dettaglio };
  }

  const alboCols = [
    {
      key: 'anno', label: 'Stagione', l: true, sticky: true,
      html: (r) => (r.pre
        ? `<b class="dim" title="prima dell'archivio: nessun backup completo">${h(r.anno)}</b>`
        : r.id
          ? `<a href="#/${encodeURIComponent(r.id)}/classifica"><b>${h(r.anno ?? r.id)}</b></a>`
          : `<b title="stagione non ancora in archivio: per ora solo le coppe europee">${h(r.anno)}</b>`),
    },
    ...comps.map((c) => ({
      key: c, label: c, l: true, sortable: false,
      get: (r) => r.per[c]?.vincitore ?? '',
      html: (r) => {
        const a = r.per[c];
        if (!a) return '<span class="dim">—</span>';
        return `<span class="teamcell"><b>${h(a.vincitore)}</b>${a.corretta ? ' <span class="chip" title="Vincitore corretto a mano: l’albo non conteggiava l’ultima giornata">corretto</span>' : ''} <small class="hide-sm">${h(a.dettaglio)}</small></span>`;
      },
    })),
  ];

  const at = idx.allTime ?? [];
  const atCols = [
    { key: 'rank', label: '#', l: true, cls: 'pos', sortable: false, html: (r, i) => String(i + 1) },
    { key: 'nome', label: 'Franchigia', l: true, sticky: true, html: (r) => `<span class="teamcell"><b>${h(r.nome)}</b>${r.exNomi?.length ? ` <small class="hide-sm">già ${h(r.exNomi.join(', '))}</small>` : ''}</span>` },
    { key: 'stagioni', label: 'St.', title: 'Stagioni disputate', dec: 0 },
    { key: 'titoli', label: '★', title: 'Campionati vinti', html: (r) => (r.titoli ? `<span class="chip chip--gold">${r.titoli}</span>` : '<span class="dim">0</span>') },
    { key: 'coppe', label: 'Coppe', title: 'Coppe e supercoppe vinte', dec: 0 },
    { key: 'podi', label: 'Podi', dec: 0, hide: true },
    { key: 'mediaPt', label: 'Punti/partita', dec: 2, cls: 'sep strong' },
    { key: 'posMedia', label: 'Posizione media', dec: 2 },
    { key: 'pt', label: 'Punti', dec: 0, hide: true },
    { key: 'g', label: 'G', dec: 0, hide: true },
    { key: 'v', label: 'V', dec: 0, hide: true },
    { key: 'n', label: 'N', dec: 0, hide: true },
    { key: 'p', label: 'P', dec: 0, hide: true },
    { key: 'gf', label: 'GF', dec: 0, cls: 'sep' },
    { key: 'gs', label: 'GS', dec: 0 },
    { key: 'dr', label: 'DR', html: (r) => `${r.dr > 0 ? '+' : ''}${f0.format(r.dr)}` },
    { key: 'mediaFp', label: 'Media FP', dec: 3, cls: 'sep' },
  ];

  return `
  <div class="viewhead">
    <div>
      <h2>Albo d'oro</h2>
      <p>${idx.stagioni.length} stagioni in archivio, dal ${h(idx.stagioni[idx.stagioni.length - 1].anno)} al ${h(idx.stagioni[0].anno)}${
        (st.righe ?? []).length ? ` · più ${st.righe.length} stagioni precedenti dall'albo interno ai backup` : ''}${
        eu.righe.length ? ' · coppe europee inter-lega dichiarate dalla lega' : ''}</p>
    </div>
  </div>
  ${table(alboCols, righeAlbo, { id: 'albo' })}

  <h3 style="margin:1.5rem 0 0.5rem">Classifica all-time <span class="dim" style="font-weight:450; font-size:var(--step--1)">· ordinata per punti a partita</span></h3>
  ${table(atCols, at, { id: 'alltime' })}`;
}

/* ------------------------------------------------------------------ shell */

const emptyState = (titolo, testo) => `<div class="panel"><div class="empty"><b>${h(titolo)}</b>${h(testo)}</div></div>`;

// Viste di stagione (dipendono dalla stagione scelta) e viste globali (su tutto
// l'archivio): le seconde vivono su un hash senza stagione.
const VIEWS = {
  classifica: { label: 'Classifica', render: viewClassifica },
  calendario: { label: 'Calendario', render: viewCalendario },
  rose: { label: 'Rose', render: viewRose },
  statistiche: { label: 'Statistiche', render: viewStatistiche },
  // Raggiungibile dal risultato nel calendario, non dalle linguette.
  partita: { label: 'Partita', render: viewPartita, nascosta: true },
};
const GLOBALI = {
  palmares: { label: 'Palmarès', render: viewPalmares },
  albo: { label: "Albo d'oro", render: viewAlbo },
  franchigie: { label: 'Franchigie', render: viewFranchigie },
  'rose-2026-27': { label: 'Rose 2026/27', render: viewRoseFg },
  'top-manager': { label: 'Top Manager', render: viewTopManager },
  fantamilioni: { label: 'Fantamilioni', render: viewFinanze },
};

function renderTabs() {
  tabsEl.innerHTML =
    Object.entries(VIEWS).filter(([, v]) => !v.nascosta).map(([k, v]) =>
      `<a class="tab" href="#/${encodeURIComponent(state.seasonId ?? '')}/${k}"${state.view === k ? ' aria-current="page"' : ''}>${v.label}</a>`).join('') +
    Object.entries(GLOBALI).map(([k, v]) =>
      `<a class="tab" href="#/${k}"${state.view === k ? ' aria-current="page"' : ''}>${v.label}</a>`).join('');
}

function renderSeasonSelect() {
  seasonSel.innerHTML = state.index.stagioni
    .map((s) => `<option value="${h(s.id)}"${s.id === state.seasonId ? ' selected' : ''}>${h(s.anno ?? s.id)}${s.campione ? ` — ${h(s.campione)}` : ''}</option>`).join('');
  seasonSel.disabled = !!GLOBALI[state.view];
  seasonSel.title = GLOBALI[state.view] ? 'Questa pagina copre tutte le stagioni' : '';
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(queryPart ?? '');
  if (GLOBALI[parts[0]]) {
    return { seasonId: state.seasonId ?? state.index.stagioni[0]?.id, view: parts[0], params };
  }
  const seasonId = state.index.stagioni.some((s) => s.id === parts[0]) ? parts[0] : state.index.stagioni[0]?.id;
  const view = VIEWS[parts[1]] ? parts[1] : 'classifica';
  return { seasonId, view, params };
}

async function route() {
  const { seasonId, view, params } = parseHash();
  const changedContext = seasonId !== state.seasonId || view !== state.view;
  Object.assign(state, { seasonId, view, params });
  if (changedContext) state.sort = null;

  renderTabs();
  renderSeasonSelect();

  try {
    if (GLOBALI[view]) {
      document.title = `${state.index.lega} · ${GLOBALI[view].label}`;
      // Anche una vista globale può caricare dati aggiuntivi (le rose 2026/27).
      app.innerHTML = `<div class="view">${await GLOBALI[view].render()}</div>`;
    } else {
      const s = await loadSeason(seasonId);
      document.title = `${s.lega} ${s.anno ?? ''} · ${VIEWS[view].label}`;
      // Alcune viste caricano dati aggiuntivi (i tabellini), quindi sono async.
      app.innerHTML = `<div class="view">${await VIEWS[view].render(s)}</div>`;
    }
  } catch (err) {
    app.innerHTML = `<div class="panel"><div class="empty"><b>Dati non disponibili</b>${h(err.message)}<br><br>
      Genera i JSON con <code>node tools/build.mjs</code> e servi la cartella <code>docs/</code> via HTTP (non con <code>file://</code>).</div></div>`;
  }

  if (state.restoreFocus) {
    const { id, caret } = state.restoreFocus;
    state.restoreFocus = null;
    const el = document.getElementById(id);
    if (el) {
      el.focus({ preventScroll: true });
      const pos = Math.min(caret ?? el.value.length, el.value.length);
      try { el.setSelectionRange(pos, pos); } catch (e) { /* input non testuale */ }
    }
  } else if (changedContext) {
    window.scrollTo({ top: 0 });
  }
}

/* ---------------------------------------------------------------- eventi */

// ordinamento tabelle + controlli segmentati + pager: un solo listener delegato
app.addEventListener('click', (e) => {
  const th = e.target.closest('th[data-sort]');
  if (th) {
    const key = th.dataset.sort, tid = th.dataset.table;
    const numeric = !th.classList.contains('l');
    const same = state.sort && state.sort.key === key && state.sort.tid === tid;
    state.sort = same
      ? (state.sort.dir === 'desc' ? { tid, key, dir: 'asc' } : null)
      : { tid, key, dir: numeric ? 'desc' : 'asc' };
    route();
    return;
  }
  const seg = e.target.closest('.segmented button');
  if (seg) {
    const param = seg.closest('.segmented').dataset.param;
    const p = new URLSearchParams(state.params);
    p.set(param, seg.dataset.val);
    if (param === 'c') p.delete('gio');
    setHash(state.view, p);
    return;
  }
  const pg = e.target.closest('.pager button');
  if (pg && pg.dataset.gio) {
    const p = new URLSearchParams(state.params);
    p.set('gio', pg.dataset.gio);
    setHash(state.view, p);
  }
});

app.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('th[data-sort]')) {
    e.preventDefault();
    e.target.click();
  }
});

app.addEventListener('change', (e) => {
  const p = new URLSearchParams(state.params);
  if (e.target.id === 'gio-select') { p.set('gio', e.target.value); setHash(state.view, p); }
  if (e.target.id === 'sq-select') {
    e.target.value ? p.set('sq', e.target.value) : p.delete('sq');
    p.delete('gio');
    setHash(state.view, p);
  }
  if (e.target.id === 'rosa-select') { p.set('sq', e.target.value); p.delete('q'); setHash(state.view, p); }
});

// Ricerca nelle rose: la query finisce nell'hash (link condivisibile) con debounce.
// Il re-render distrugge l'input, quindi focus e posizione del cursore vengono
// ripristinati da route() *dopo* il render: nessuna corsa col timing di rAF.
let qTimer;
app.addEventListener('input', (e) => {
  if (e.target.id !== 'rosa-q') return;
  clearTimeout(qTimer);
  const val = e.target.value;
  const caret = e.target.selectionStart;
  qTimer = setTimeout(() => {
    state.restoreFocus = { id: 'rosa-q', caret };
    const p = new URLSearchParams(state.params);
    val ? p.set('q', val) : p.delete('q');
    setHash(state.view, p);
  }, 220);
});

seasonSel.addEventListener('change', () => {
  state.sort = null;
  location.hash = `#/${encodeURIComponent(seasonSel.value)}/${GLOBALI[state.view] ? 'classifica' : state.view}`;
});

document.getElementById('theme').addEventListener('click', (e) => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('jp-theme', dark ? 'dark' : 'light'); } catch (err) { /* modalità privata */ }
  syncThemeIcon();
  e.currentTarget.blur();
});

function syncThemeIcon() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.querySelectorAll('.ico-sun').forEach((el) => { el.style.display = dark ? 'none' : ''; });
  document.querySelectorAll('.ico-moon').forEach((el) => { el.style.display = dark ? '' : 'none'; });
  document.getElementById('theme').setAttribute('title', dark ? 'Passa al tema chiaro' : 'Passa al tema scuro');
}

window.addEventListener('hashchange', route);

/* ------------------------------------------------------------------- avvio */

(async function start() {
  syncThemeIcon();
  try {
    state.index = await loadIndex();
  } catch (err) {
    app.innerHTML = `<div class="panel"><div class="empty"><b>Archivio vuoto</b>${h(err.message)}<br><br>
      Genera i dati con <code>node tools/build.mjs</code>, poi ricarica.</div></div>`;
    return;
  }
  if (!state.index.stagioni.length) {
    app.innerHTML = emptyState('Nessuna stagione', 'Copia le cartelle di backup in seasons/ e lancia node tools/build.mjs.');
    return;
  }
  document.querySelector('.brandmark').innerHTML = `${h(state.index.lega)} <span>archivio storico</span>`;
  await route();
})();
