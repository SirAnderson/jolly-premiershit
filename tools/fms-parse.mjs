/**
 * Parser dei backup FMS (FantaMaster Suite / skin ReVo).
 *
 * I file di backup sono sorgenti JavaScript che dichiarano array di oggetti
 * costruiti con costruttori a posizione fissa: `a[1]=new C(7,2,3,1,"Piazza Affari",...)`.
 * Le stringhe ricorrenti sono deduplicate in variabili-etichetta (`xg153`, `xa21`, `xc60`)
 * definite nello stesso file o in un file fratello.
 *
 * Questo modulo non valuta il JavaScript: estrae le chiamate `new X(...)` con un
 * tokenizer che rispetta stringhe e parentesi, poi risolve le etichette.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Legge un file di backup gestendo sia UTF-8 sia Windows-1252 (export vecchi). */
export function readSource(file) {
  const buf = fs.readFileSync(file);
  let text = buf.toString('utf8');
  if (text.includes('�')) text = buf.toString('latin1');
  return text;
}

/** Raccoglie le variabili-etichetta (`xg12="..."`, `var xc60="..."`) di un sorgente. */
export function collectLabels(text, into = {}) {
  for (const m of text.matchAll(/^\s*(?:var\s+)?(x[a-zA-Z]+\d+)\s*=\s*(["'])([\s\S]*?)\2\s*$/gm)) {
    into[m[1]] = m[3];
  }
  return into;
}

/** Divide una lista di argomenti su virgole di primo livello, rispettando stringhe. */
function splitArgs(src) {
  const out = [];
  let cur = '', quote = null, depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      cur += ch;
      if (ch === quote && src[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Converte un token di argomento nel suo valore (stringa, numero o etichetta risolta). */
function coerce(token, labels) {
  if (token === '') return '';
  const q = token[0];
  if (q === '"' || q === "'") return token.slice(1, -1).replace(/\\(['"])/g, '$1');
  if (Object.prototype.hasOwnProperty.call(labels, token)) return labels[token];
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token)) return Number(token);
  return token;
}

/**
 * Estrae tutte le chiamate `new <ctor>(...)` di un sorgente come array di valori.
 * Cammina fino alla parentesi di chiusura corrispondente: robusto a virgole nelle stringhe.
 */
export function extractCalls(text, ctor, labels = {}) {
  const rows = [];
  const needle = new RegExp(`new\\s+${ctor}\\s*\\(`, 'g');
  let m;
  while ((m = needle.exec(text))) {
    let i = m.index + m[0].length, depth = 1, quote = null, body = '';
    for (; i < text.length && depth > 0; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === quote && text[i - 1] !== '\\') quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) break; }
      body += ch;
    }
    rows.push(splitArgs(body).map((t) => coerce(t, labels)));
    needle.lastIndex = i;
  }
  return rows;
}

/** Estrae `var nome="valore"` / `var nome=123` di primo livello. */
export function extractVars(text) {
  const out = {};
  for (const m of text.matchAll(/^\s*var\s+([A-Za-z_]\w*)\s*=\s*(?:(["'])([\s\S]*?)\2|([-\d.]+))\s*;?\s*$/gm)) {
    out[m[1]] = m[2] ? m[3] : Number(m[4]);
  }
  return out;
}

const RUOLI = { 1: 'P', 2: 'D', 3: 'C', 4: 'A' };
export const RUOLO_NOME = { P: 'Portieri', D: 'Difensori', C: 'Centrocampisti', A: 'Attaccanti' };

/**
 * Prefissi dei file di backup: `fms` (FantaMaster Suite, stagioni recenti) e
 * `fcm` (export piu' vecchi). Cambia solo il nome dei file: i costruttori sono
 * gli stessi, verificati sulle firme dichiarate nei file *Funzioni.js.
 */
const PREFISSI = ['fms', 'fcm'];
const RE_LEGA = new RegExp(`^(${PREFISSI.join('|')})legadati\\.js$`);

/** Trova ricorsivamente le cartelle-stagione (quelle col file ...LegaDati.js). */
export function findSeasonDirs(roots, maxDepth = 3) {
  const found = new Set();
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && RE_LEGA.test(e.name.toLowerCase()))) {
      found.add(path.resolve(dir));
      return; // una cartella-stagione non contiene altre stagioni
    }
    if (depth >= maxDepth) return;
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      walk(path.join(dir, e.name), depth + 1);
    }
  };
  for (const r of roots) walk(path.resolve(r), 0);
  return [...found].sort();
}

/** Legge tutti i file di una cartella-stagione e costruisce la mappa etichette condivisa. */
function loadSeasonFiles(dir) {
  const files = {};
  const labels = {};
  for (const name of fs.readdirSync(dir)) {
    if (!name.toLowerCase().endsWith('.js')) continue; // ignora i .php gemelli
    const text = readSource(path.join(dir, name));
    files[name] = text;
    collectLabels(text, labels);
  }
  return { files, labels };
}

/** Prende un file logico ("ClassificaDati.js") provando i prefissi noti. */
const pick = (files, base) => {
  const nomi = Object.keys(files);
  for (const p of [...PREFISSI.map((p) => p + base), base]) {
    const k = nomi.find((n) => n.toLowerCase() === p.toLowerCase());
    if (k) return files[k];
  }
  return '';
};

const pickAll = (files, re) =>
  Object.keys(files).filter((k) => re.test(k)).sort((a, b) => {
    const n = (s) => Number(s.match(/(\d+)\.js$/)?.[1] ?? 0);
    return n(a) - n(b);
  }).map((k) => ({ name: k, text: files[k] }));

/**
 * Sceglie quale coppia di fantapunti dell'incontro genera i gol.
 * Le stagioni recenti espongono sia il punteggio base sia quello col modificatore
 * difesa; il secondo è quello ufficiale. Invece di assumerlo, misuriamo quale
 * coppia concorda meglio col risultato in gol.
 */
function detectOfficialPair(matches) {
  const score = (a, b) => {
    let ok = 0, tot = 0;
    for (const m of matches) {
      if (m[a] == null || m[b] == null) continue;
      if (!m.giocata) continue;
      const df = Math.sign(m[a] - m[b]), dg = Math.sign(m.golCasa - m.golOspite);
      if (df === 0 && dg === 0) { ok++; tot++; continue; }
      if (df !== 0) { tot++; if (df === dg || dg === 0) ok++; }
    }
    return tot ? ok / tot : 0;
  };
  const hasMod = matches.some((m) => m.fpModCasa != null);
  if (!hasMod) return 'base';
  return score('fpModCasa', 'fpModOspite') >= score('fpCasa', 'fpOspite') ? 'mod' : 'base';
}

/** Ricalcola una classifica dagli incontri: usata come verifica e come fallback. */
function computeStandings(matches, teamsById) {
  const T = new Map();
  const blank = (id, nome) => ({
    squadraId: id, nome, pt: 0, g: 0, v: 0, n: 0, p: 0,
    vc: 0, nc: 0, pc: 0, vf: 0, nf: 0, pf: 0,
    gf: 0, gs: 0, gfc: 0, gsc: 0, gff: 0, gsf: 0,
    totFp: 0, totFpBase: 0, totSub: 0, totSubBase: 0, maxFp: null, minFp: null,
    cleanSheet: 0, forma: [], migliore: null, peggiore: null,
  });
  // Chiave sul nome, non sull'id: gli id squadra sono locali alla lega e in un
  // girone possono comparire due squadre diverse con lo stesso id.
  const get = (id, nome) => {
    const k = nome || teamsById.get(id)?.nome || String(id);
    if (!T.has(k)) T.set(k, blank(id, k));
    return T.get(k);
  };
  for (const m of matches) {
    if (!m.giocata || m.riposo) continue;
    const sides = [
      { t: get(m.casaId, m.casa), gf: m.golCasa, gs: m.golOspite, fp: m.fp, fpBase: m.fpBase, sub: m.fpAvv, subBase: m.fpBaseAvv, casa: true, opp: m.ospite },
      { t: get(m.ospiteId, m.ospite), gf: m.golOspite, gs: m.golCasa, fp: m.fpAvv, fpBase: m.fpBaseAvv, sub: m.fp, subBase: m.fpBase, casa: false, opp: m.casa },
    ];
    for (const s of sides) {
      const t = s.t;
      t.g++; t.gf += s.gf; t.gs += s.gs;
      t.totFp += s.fp ?? 0; t.totFpBase += s.fpBase ?? 0;
      t.totSub += s.sub ?? 0; t.totSubBase += s.subBase ?? 0;
      if (s.fp != null) {
        if (t.maxFp == null || s.fp > t.maxFp) { t.maxFp = s.fp; t.migliore = { gio: m.gio, fp: s.fp, avv: s.opp }; }
        if (t.minFp == null || s.fp < t.minFp) { t.minFp = s.fp; t.peggiore = { gio: m.gio, fp: s.fp, avv: s.opp }; }
      }
      if (s.gs === 0) t.cleanSheet++;
      const res = s.gf > s.gs ? 'V' : s.gf === s.gs ? 'N' : 'P';
      t.forma.push(res);
      if (res === 'V') { t.v++; t.pt += 3; s.casa ? t.vc++ : t.vf++; }
      else if (res === 'N') { t.n++; t.pt += 1; s.casa ? t.nc++ : t.nf++; }
      else { t.p++; s.casa ? t.pc++ : t.pf++; }
      if (s.casa) { t.gfc += s.gf; t.gsc += s.gs; } else { t.gff += s.gf; t.gsf += s.gs; }
    }
  }
  for (const t of T.values()) {
    t.dr = t.gf - t.gs;
    t.mediaFp = t.g ? +(t.totFp / t.g).toFixed(3) : 0;
    t.mediaFpBase = t.g ? +(t.totFpBase / t.g).toFixed(3) : 0;
    t.mediaSub = t.g ? +(t.totSub / t.g).toFixed(3) : 0;
    t.mediaSubBase = t.g ? +(t.totSubBase / t.g).toFixed(3) : 0;
    t.totFp = +t.totFp.toFixed(2);
    t.totFpBase = +t.totFpBase.toFixed(2);
    let run = 0, bestV = 0, unb = 0, bestU = 0;
    for (const r of t.forma) {
      run = r === 'V' ? run + 1 : 0; bestV = Math.max(bestV, run);
      unb = r !== 'P' ? unb + 1 : 0; bestU = Math.max(bestU, unb);
    }
    t.filottoV = bestV; t.imbattuto = bestU;
  }
  return [...T.values()].sort(
    (a, b) => b.pt - a.pt || b.dr - a.dr || b.gf - a.gf || b.totFp - a.totFp || a.nome.localeCompare(b.nome),
  );
}

/** Posizione in classifica dopo ogni giornata (per il grafico andamento). */
function computeAndamento(matches) {
  const giornate = [...new Set(matches.filter((m) => m.giocata && !m.riposo).map((m) => m.gio))].sort((a, b) => a - b);
  const acc = new Map();
  const out = new Map();
  for (const gio of giornate) {
    for (const m of matches.filter((x) => x.gio === gio && x.giocata && !x.riposo)) {
      for (const [id, gf, gs, fp] of [
        [m.casaId, m.golCasa, m.golOspite, m.fp],
        [m.ospiteId, m.golOspite, m.golCasa, m.fpAvv],
      ]) {
        const t = acc.get(id) ?? { pt: 0, dr: 0, gf: 0, fp: 0 };
        t.pt += gf > gs ? 3 : gf === gs ? 1 : 0;
        t.dr += gf - gs; t.gf += gf; t.fp += fp ?? 0;
        acc.set(id, t);
      }
    }
    const ord = [...acc.entries()].sort((a, b) => b[1].pt - a[1].pt || b[1].dr - a[1].dr || b[1].gf - a[1].gf || b[1].fp - a[1].fp);
    ord.forEach(([id, t], i) => {
      if (!out.has(id)) out.set(id, []);
      out.get(id).push({ gio, pos: i + 1, pt: t.pt });
    });
  }
  return Object.fromEntries(out);
}

/** Parsa una singola cartella-stagione in un oggetto JSON pronto per il sito. */
export function parseSeason(dir) {
  const warnings = [];
  const { files, labels } = loadSeasonFiles(dir);
  const lega = extractVars(pick(files, 'LegaDati.js'));
  if (!lega.stagione && !lega.anno) warnings.push('fmsLegaDati.js: stagione/anno non trovati');

  // --- squadre -------------------------------------------------------------
  const squadre = extractCalls(pick(files, 'FantasquadreDati.js'), 'F', labels).map((f) => ({
    id: Number(f[0]), nome: String(f[1]), allenatore: String(f[2] ?? ''),
    crediti: typeof f[8] === 'number' ? f[8] : null,
  }));
  const teamsById = new Map(squadre.map((s) => [s.id, s]));

  // --- competizioni e gironi ----------------------------------------------
  const compSrc = pick(files, 'CompetizioniDati.js');
  const competizioni = extractCalls(compSrc, 'Competizione', labels).map((f) => ({ id: Number(f[0]), nome: String(f[1]) }));
  const gironi = extractCalls(compSrc, 'Girone', labels).map((f) => ({
    id: Number(f[0]), compId: Number(f[1]), nome: String(f[3] ?? ''),
  }));
  const gironeById = new Map(gironi.map((g) => [g.id, g]));
  const compById = new Map(competizioni.map((c) => [c.id, c]));

  // --- calendario / incontri ----------------------------------------------
  const rawInc = extractCalls(pick(files, 'CalendarioDati.js'), 'I', labels);
  let matches = rawInc.map((f) => {
    const arity = f.length;
    const casaId = Number(f[11]) || 0, ospiteId = Number(f[12]) || 0;
    const casa = String(f[15] ?? ''), ospite = String(f[16] ?? '');
    const golCasa = Number(f[17]) || 0, golOspite = Number(f[18]) || 0;
    const fpBaseCasa = arity > 20 ? Number(f[19]) : null;
    const fpBaseOspite = arity > 20 ? Number(f[20]) : null;
    const fpModCasa = arity > 22 ? Number(f[21]) : null;
    const fpModOspite = arity > 22 ? Number(f[22]) : null;
    const riposo = ospiteId === 0 || casaId === 0 || ospite === '0' || casa === '0' || ospite === '' || casa === '';
    // Il campo 3 è `Giocato` secondo la firma di I(): usato quando è un flag 0/1,
    // altrimenti si ricade sull'euristica (nessun gol e nessun fantapunto).
    const flag = Number(f[3]);
    const giocatoFlag = flag === 0 || flag === 1 ? flag === 1 : null;
    return {
      id: Number(f[0]), compId: Number(f[6]), comp: String(f[7] ?? ''),
      gironeId: Number(f[8]), girone: String(f[9] ?? ''),
      gio: Number(f[10]), label: String(f[5] ?? ''),
      casaId, ospiteId, casa, ospite, golCasa, golOspite,
      fpCasa: fpBaseCasa, fpOspite: fpBaseOspite, fpModCasa, fpModOspite,
      riposo,
      giocata: !riposo && (giocatoFlag ?? !(golCasa === 0 && golOspite === 0 && !fpBaseCasa && !fpModCasa)),
    };
  });
  const pairKind = detectOfficialPair(matches);
  matches = matches.map((m) => ({
    ...m,
    fp: pairKind === 'mod' ? m.fpModCasa : m.fpCasa,
    fpAvv: pairKind === 'mod' ? m.fpModOspite : m.fpOspite,
    fpBase: m.fpCasa,
    fpBaseAvv: m.fpOspite,
  }));
  if (pairKind === 'base' && matches.some((m) => m.fpModCasa != null)) {
    warnings.push('fantapunti ufficiali = colonna base (il modificatore non spiega i gol)');
  }

  // --- classifiche ufficiali (file) + ricalcolo di verifica ----------------
  // Firma dichiarata in <prefisso>ClassificaFunzioni.js degli export vecchi:
  // C(ID, IDGirone, IDCompetizione, Pos, Nome, Presidente, Punti, PCV, PCN, PCP,
  //   PFV, PFN, PFP, RCF, RCS, RFF, RFS, MI, PMed, PMin, PMax, PDevSt, PAvv, PTot,
  //   TMed, TMin, TMax, TDevSt, TAvv, TTot, bm)
  // MI = media inglese (punti − 2 × partite), non una penalizzazione: la
  // penalizzazione/bonus è `bm`, l'ultimo campo (intestazione "B/M").
  const rawCla = extractCalls(pick(files, 'ClassificaDati.js'), 'C', labels);
  const twoBlocks = rawCla.length > 0 && rawCla[0].length >= 31;
  const mapOfficial = (f) => {
    const base = 18;
    const off = twoBlocks ? 24 : 18; // blocco col modificatore quando presente
    const num = (i) => (typeof f[i] === 'number' ? f[i] : null);
    const vc = num(7) ?? 0, nc = num(8) ?? 0, pc = num(9) ?? 0;
    const vf = num(10) ?? 0, nf = num(11) ?? 0, pf = num(12) ?? 0;
    const gfc = num(13) ?? 0, gsc = num(14) ?? 0, gff = num(15) ?? 0, gsf = num(16) ?? 0;
    return {
      squadraId: Number(f[0]), gironeId: Number(f[1]), pos: Number(f[3]),
      nome: String(f[4]), allenatore: String(f[5] ?? ''), pt: num(6) ?? 0,
      vc, nc, pc, vf, nf, pf,
      v: vc + vf, n: nc + nf, p: pc + pf, g: vc + nc + pc + vf + nf + pf,
      gfc, gsc, gff, gsf, gf: gfc + gff, gs: gsc + gsf, dr: gfc + gff - gsc - gsf,
      pen: num(f.length - 1) ?? 0,
      mediaFp: num(off) ?? 0, minFp: num(off + 1), maxFp: num(off + 2),
      devSt: num(off + 3) || null, mediaSub: num(off + 4) ?? 0, totFp: num(off + 5) ?? 0,
      // Anche la media dell'avversario esiste in due versioni: PAvv (senza
      // modificatore) e TAvv (con). Vanno tenute distinte come tutto il resto.
      mediaFpBase: num(base) ?? 0, mediaSubBase: num(base + 4) ?? 0, totFpBase: num(base + 5) ?? 0,
      devStBase: num(base + 3) || null,
    };
  };
  const official = rawCla.map(mapOfficial);
  if (rawCla.length && !twoBlocks) warnings.push(`fmsClassificaDati.js: arità ${rawCla[0].length} (atteso 31) — statistiche mappate sul blocco singolo`);

  // Competizioni inter-lega (Champions/Europa League e simili contro altre leghe):
  // i dati delle squadre avversarie stanno in un backup separato, quindi le
  // escludiamo. Riconoscibili perche' vi compaiono squadre marcate con la lega
  // di provenienza fra graffe, es. "Splinter Team {ZIBELLIGA}".
  const compEsterne = new Set(
    matches.filter((m) => /\{[^}]+\}/.test(m.casa) || /\{[^}]+\}/.test(m.ospite)).map((m) => m.compId),
  );
  const competizioniEscluse = [...new Set(matches.filter((m) => compEsterne.has(m.compId)).map((m) => m.comp))];
  // I gironi vanno raccolti prima di filtrare gli incontri: in alcuni export
  // arrGironi e' vuoto e l'unica fonte e' il calendario.
  const gironiEsterni = new Set([
    ...gironi.filter((g) => compEsterne.has(g.compId)).map((g) => g.id),
    ...matches.filter((m) => compEsterne.has(m.compId)).map((m) => m.gironeId),
  ]);
  if (compEsterne.size) {
    matches = matches.filter((m) => !compEsterne.has(m.compId));
    warnings.push(`competizioni inter-lega escluse: ${competizioniEscluse.join(', ')}`);
  }

  const classifiche = [];
  const gruppiGirone = [...new Set([...official.map((r) => r.gironeId), ...matches.map((m) => m.gironeId)])]
    .filter((g) => g > 0 && !gironiEsterni.has(g)).sort((a, b) => a - b);

  for (const gid of gruppiGirone) {
    const g = gironeById.get(gid);
    const inc = matches.filter((m) => m.gironeId === gid);
    const computed = computeStandings(inc, teamsById);
    const byId = new Map(computed.map((c) => [c.nome, c]));
    let righe = official.filter((r) => r.gironeId === gid).sort((a, b) => a.pos - b.pos);
    let fonte = 'file';
    if (!righe.length) {
      fonte = 'ricalcolo';
      righe = computed.map((c, i) => ({ ...c, pos: i + 1, gironeId: gid, allenatore: teamsById.get(c.squadraId)?.allenatore ?? '' }));
    } else {
      for (const r of righe) {
        const c = byId.get(r.nome);
        if (!c) continue;
        if (c.pt !== r.pt || c.gf !== r.gf || c.gs !== r.gs) {
          warnings.push(`girone ${gid} · ${r.nome}: file ${r.pt}pt ${r.gf}:${r.gs} vs ricalcolo ${c.pt}pt ${c.gf}:${c.gs}`);
        }
        Object.assign(r, {
          forma: c.forma, cleanSheet: c.cleanSheet, filottoV: c.filottoV, imbattuto: c.imbattuto,
          migliore: c.migliore, peggiore: c.peggiore,
        });
      }
    }
    const compId = g?.compId ?? inc[0]?.compId ?? 0;
    classifiche.push({
      gironeId: gid, girone: g?.nome ?? inc[0]?.girone ?? `Girone ${gid}`,
      compId, comp: compById.get(compId)?.nome ?? inc[0]?.comp ?? '',
      fonte, giornate: [...new Set(inc.filter((m) => m.giocata).map((m) => m.gio))].length,
      righe,
    });
  }

  // --- rose ----------------------------------------------------------------
  const statsGiocatori = parseQuery(pickQueryTuttiIDati(files, warnings));
  const statsByName = new Map(statsGiocatori.map((s) => [normName(s.nome), s]));
  const roseRaw = extractCalls(pick(files, 'FantasquadreDati.js'), 'R', labels);
  const rosePerSquadra = new Map(squadre.map((s) => [s.id, []]));
  for (const f of roseRaw) {
    const sqId = Number(f[0]);
    const nome = String(f[2] ?? '');
    const st = statsByName.get(normName(nome)) ?? null;
    const row = {
      nome, ruolo: RUOLI[Number(f[1])] ?? '?', serieA: String(f[3] ?? ''),
      // Campo 7 = crediti pagati: verificato contro arrBilanci (371 movimenti su 373).
      costo: Number(f[7]) || 0,
      quota: st?.quota ?? null, pres: st?.pres ?? null, mv: st?.mv ?? null, fm: st?.fm ?? null,
      gf: st?.gf ?? null, gs: st?.gs ?? null, ass: st?.ass ?? null,
      amm: st?.amm ?? null, esp: st?.esp ?? null, rp: st?.rp ?? null, autogol: st?.autogol ?? null,
    };
    if (!rosePerSquadra.has(sqId)) rosePerSquadra.set(sqId, []);
    rosePerSquadra.get(sqId).push(row);
  }
  // fallback: se arrRose è vuoto ricostruiamo dai "Tesserato In" della query
  if (![...rosePerSquadra.values()].some((v) => v.length) && statsGiocatori.length) {
    warnings.push('arrRose vuoto: rose ricostruite dal campo "Tesserato In" della query');
    for (const st of statsGiocatori) {
      const sq = squadre.find((s) => s.nome === st.tesseratoIn);
      if (!sq) continue;
      rosePerSquadra.get(sq.id).push({
        nome: st.nome, ruolo: st.ruolo, serieA: st.squadraA, costo: null,
        quota: st.quota, pres: st.pres, mv: st.mv, fm: st.fm, gf: st.gf, gs: st.gs,
        ass: st.ass, amm: st.amm, esp: st.esp, rp: st.rp, autogol: st.autogol,
      });
    }
  }
  const ordine = { P: 0, D: 1, C: 2, A: 3, '?': 4 };
  const rose = squadre.map((s) => ({
    squadraId: s.id,
    giocatori: (rosePerSquadra.get(s.id) ?? []).sort(
      (a, b) => ordine[a.ruolo] - ordine[b.ruolo] || a.nome.localeCompare(b.nome),
    ),
  }));

  // --- identità stagione ---------------------------------------------------
  // Gli export vecchi scrivono "2015/2016", i recenti "2024/25": normalizziamo.
  const anno = normAnno(lega.anno);
  const id = anno ? anno.replace(/\//g, '-') : `stagione-${lega.stagione ?? path.basename(dir)}`;
  const campionato = pickCampionato(classifiche);

  return {
    id,
    cartella: path.basename(dir),
    lega: String(lega.nomelega ?? 'Lega'),
    stagione: Number(lega.stagione) || null,
    anno: anno || null,
    aggiornamento: /^-?\d/.test(String(lega.aggiornamento ?? '')) && !String(lega.aggiornamento).includes('-0001')
      ? String(lega.aggiornamento) : null,
    fantapuntiUfficiali: pairKind === 'mod' ? 'con modificatore' : 'base',
    competizioniEscluse,
    squadre,
    competizioni: competizioni.filter((c) => !compEsterne.has(c.id)),
    gironi: gironi.filter((g) => !gironiEsterni.has(g.id)),
    classifiche, rose,
    calendario: matches.map((m) => ({
      id: m.id, // serve per collegare il tabellino della partita
      compId: m.compId, comp: m.comp, gironeId: m.gironeId, girone: m.girone,
      gio: m.gio, label: m.label,
      casaId: m.casaId, ospiteId: m.ospiteId, casa: m.casa, ospite: m.ospite,
      golCasa: m.golCasa, golOspite: m.golOspite,
      fpCasa: m.fp, fpOspite: m.fpAvv,
      fpBaseCasa: m.fpBase, fpBaseOspite: m.fpBaseAvv,
      riposo: m.riposo, giocata: m.giocata,
    })),
    andamento: campionato ? computeAndamento(matches.filter((m) => m.gironeId === campionato.gironeId)) : {},
    campionatoGironeId: campionato?.gironeId ?? null,
    statistiche: buildStats(matches, campionato),
    albo: buildAlbo(classifiche, matches),
    alboStorico: parseAlboStorico(pick(files, 'AlboDOroDati.js')),
    tabellini: parseTabellini(files, labels, matches, warnings),
    warnings,
  };
}

const normName = (s) => String(s).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();

/** "2015/2016" → "2015/16"; "2024/25" resta invariato. */
function normAnno(raw) {
  const s = String(raw ?? '').trim();
  const m = s.match(/^(\d{4})\s*\/\s*(\d{2,4})$/);
  return m ? `${m[1]}/${m[2].slice(-2)}` : s;
}

/**
 * Albo d'oro incluso in alcuni export: elenco storico dei piazzamenti, anche di
 * stagioni per cui non esiste un backup.
 *   AdOC(IDc, idAttuale, nome, iniziataNel)   competizioni storiche
 *   AdOF(IDf, idAttuale, nome, iniziataNel)   fantasquadre storiche
 *   AdOP(idCompetizione, idSquadra, anno, stagione, posizione, presidente, punti, note)
 * Gli id sono locali al singolo export, quindi risolviamo subito in nomi.
 */
function parseAlboStorico(text) {
  if (!text) return [];
  const comp = new Map(extractCalls(text, 'AdOC').map((f) => [Number(f[0]), String(f[2] ?? '')]));
  const squadre = new Map(extractCalls(text, 'AdOF').map((f) => [Number(f[0]), String(f[2] ?? '')]));
  return extractCalls(text, 'AdOP').map((f) => ({
    competizione: comp.get(Number(f[0])) ?? '',
    squadra: squadre.get(Number(f[1])) ?? '',
    // L'id della squadra è l'identità vera dell'era pre-archivio: il nome è solo
    // l'etichetta che l'albo conserva per quell'id, unica per tutte le stagioni.
    idSquadra: Number(f[1]),
    anno: Number(f[2]) || null,
    stagione: Number(f[3]) || null,
    posizione: Number(f[4]) || null,
    allenatore: String(f[5] ?? ''),
    punti: typeof f[6] === 'number' ? f[6] : null,
    note: String(f[7] ?? ''),
  })).filter((r) => r.competizione && r.squadra && r.anno);
}

/**
 * Individua la query "Tutti i dati", cioe' quella con tutte le statistiche per
 * giocatore. L'indice del file cambia fra versioni: negli export recenti e' Q1,
 * in quelli vecchi e' Q43 (Q1 e' la classifica cannonieri). Si parte dai nomi
 * dichiarati in QueryDati.js e, se non bastano, si prende la query con
 * l'intestazione piu' ricca fra quelle che hanno media voto e fantamedia.
 */
function pickQueryTuttiIDati(files, warnings) {
  const elenco = extractCalls(pick(files, 'QueryDati.js'), 'Query');
  const voce = elenco.find((q) => /tutti i dati/i.test(String(q[1] ?? '')));
  if (voce) {
    const src = pick(files, `QueryQ${Number(voce[0])}.js`);
    if (src) return src;
  }
  const candidati = Object.keys(files)
    .filter((k) => /QueryQ\d+\.js$/i.test(k))
    .map((k) => {
      const head = String(extractCalls(files[k], 'RisQuery')[0]?.[0] ?? '').split('%');
      return { k, head, n: head.length };
    })
    .filter((c) => c.head.includes('MVT') && c.head.includes('FMT'))
    .sort((a, b) => b.n - a.n);
  if (!candidati.length) {
    if (Object.keys(files).some((k) => /QueryQ\d+\.js$/i.test(k))) {
      warnings.push('nessuna query con media voto e fantamedia: rose senza statistiche');
    }
    return '';
  }
  return files[candidati[0].k];
}

/** Parsa la query: prima riga = intestazione, righe successive = valori separati da %. */
function parseQuery(text) {
  const rows = extractCalls(text, 'RisQuery').map((f) => String(f[0]).split('%'));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim());
  const col = (name) => head.indexOf(name);
  const idx = {
    nome: col('Giocatore'), squadraA: col('Squadra'), ruolo: col('Ruolo'), cod: col('Cod'),
    quota: col('FMld'), tess: col('Ts'), pres: col('Pres'), mv: col('MVT'), fm: col('FMT'),
    gf: col('GF'), gs: col('GS'), ass: col('Ass'), amm: col('Amm'), esp: col('Esp'),
    rp: col('RP'), autogol: col('AGol'), tesseratoIn: col('Tesserato In'),
  };
  // Gli export vecchi scrivono i decimali con la virgola ("5,848"): va
  // normalizzata, altrimenti Number() restituisce NaN e la statistica sparisce.
  const n = (r, i, dec = 0) => {
    if (i < 0 || r[i] == null || r[i] === '') return null;
    const v = Number(String(r[i]).trim().replace(',', '.'));
    return Number.isFinite(v) ? (dec ? +v.toFixed(dec) : v) : null;
  };
  const display = (s) => String(s ?? '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return rows.slice(1).map((r) => ({
    nome: display(r[idx.nome]),
    squadraA: idx.squadraA >= 0 ? r[idx.squadraA] : '',
    ruolo: idx.ruolo >= 0 ? r[idx.ruolo] : '?',
    quota: n(r, idx.quota), pres: n(r, idx.pres),
    mv: n(r, idx.mv, 2), fm: n(r, idx.fm, 2),
    gf: n(r, idx.gf), gs: n(r, idx.gs), ass: n(r, idx.ass),
    amm: n(r, idx.amm), esp: n(r, idx.esp), rp: n(r, idx.rp), autogol: n(r, idx.autogol),
    tesseratoIn: idx.tesseratoIn >= 0 ? (r[idx.tesseratoIn] ?? '') : '',
  }));
}

/**
 * Tabellini per giornata (RisultatiDati<N>.js). Firma dichiarata in
 * <prefisso>RisultatiFunzioni.js:
 *   T(IDIncontro, IDSquadra, IDLega, Lista, ListaSqA, Ruolo, Voto, Modif, Tot,
 *     Supplementari, ListaSupplementari, VotoSupplementari, TotaleSquadraSupplementari,
 *     FattoreCampoSupplementari, GolSupplementari,
 *     Rigori, ListaRigori, VotoRigori, GolRigori,
 *     ParzialeSquadra, FattoreCampo, ModPortiere, ModDifesa, ModCentrocampo, ModAttacco,
 *     ModModulo, ModM1Pers, ModM2Pers, ModM3Pers, TotaleSquadra, Gol)
 *
 * La testa (9 campi) e la coda (12) sono stabili; il centro varia con le versioni,
 * quindi la coda si legge dal fondo. Ruolo: 1-4 = titolare nel proprio reparto,
 * 5-8 = riserva subentrata (P/D/C/A), negativo = non ha giocato.
 * A contare nel parziale sono i primi undici con fantavoto: verificato a ogni riga.
 */
function parseTabellini(files, labels, matches, warnings) {
  const perId = new Map(matches.map((m) => [m.id, m]));
  const split = (s) => (String(s ?? '') === '' ? [] : String(s).split('%'));
  const nOrNull = (x) => {
    if (x == null || x === '' || x === 'sv/ng') return null;
    const v = Number(String(x).replace(',', '.'));
    return Number.isFinite(v) ? v : null;
  };
  const modNum = (x) => (typeof x === 'number' ? x : nOrNull(x));

  const out = [];
  let controllati = 0, discordanti = 0, nonRicostruiti = 0, senzaTabellino = 0;
  for (const { name, text } of pickAll(files, /RisultatiDati\d+\.js$/i)) {
    for (const f of extractCalls(text, 'T', labels)) {
      if (f.length < 21) continue;
      const incontroId = Number(f[0]);
      const m = perId.get(incontroId);
      if (!m) continue; // incontro di una competizione esclusa

      const tail = f.slice(-12);
      const [parziale, fattoreCampo, mP, mD, mC, mA, mModulo, m1, m2, m3, totale, gol] = tail;
      const ids = split(f[3]);
      const sqA = split(f[4]);
      const ruoli = split(f[5]).map(Number);
      const voti = split(f[6]);
      const modif = split(f[7]);
      const tot = split(f[8]);

      const giocatori = ids.map((id, i) => ({
        nome: labels['xg' + id] ?? String(id),
        serieA: labels['xa' + sqA[i]] ?? '',
        ruolo: ruoli[i] ?? 0,
        voto: nOrNull(voti[i]),
        modif: nOrNull(modif[i]),
        fantavoto: nOrNull(tot[i]),
        conta: false,
      }));

      // Chi ha davvero contato nel parziale. Due regole, provate in ordine e
      // accettate solo se la somma coincide col parziale dichiarato:
      //  1. il blocco iniziale fino al primo ruolo negativo (i non utilizzati);
      //     di norma sono 11, in 40 casi su 4076 sono 12 e la somma torna comunque;
      //  2. i primi undici con fantavoto.
      // Se nessuna torna, non si indovina: la formazione resta non ricostruita.
      const iNeg = giocatori.findIndex((g) => g.ruolo < 0);
      const candidati = [
        iNeg > 0 ? giocatori.slice(0, iNeg) : null,
        giocatori.filter((g) => g.fantavoto != null).slice(0, 11),
      ].filter(Boolean);
      let effettivi = null;
      for (const c of candidati) {
        const s = c.reduce((a, g) => a + (g.fantavoto ?? 0), 0);
        if (Math.abs(s - Number(parziale)) < 0.01) { effettivi = c; break; }
      }
      if (effettivi) for (const g of effettivi) g.conta = true;
      const senzaVoti = giocatori.every((g) => g.fantavoto == null);

      const modificatori = [
        { nome: 'Portiere', v: modNum(mP) }, { nome: 'Difesa', v: modNum(mD) },
        { nome: 'Centrocampo', v: modNum(mC) }, { nome: 'Attacco', v: modNum(mA) },
        { nome: 'Modulo', v: modNum(mModulo) }, { nome: 'Personalizzato 1', v: modNum(m1) },
        { nome: 'Personalizzato 2', v: modNum(m2) }, { nome: 'Personalizzato 3', v: modNum(m3) },
      ].filter((x) => x.v != null);

      // Verifica indipendente: il totale del tabellino deve coincidere col
      // fantapunteggio già noto dal calendario.
      const atteso = m.casaId === Number(f[1]) ? m.fp : m.fpAvv;
      controllati++;
      if (atteso != null && Math.abs(Number(totale) - atteso) > 0.01) discordanti++;
      if (!effettivi && !senzaVoti) nonRicostruiti++;
      if (senzaVoti) senzaTabellino++;

      const rigoriGol = nOrNull(f[f.length - 12 - 1]); // GolRigori, prima della coda
      out.push({
        incontroId, gio: m.gio, squadraId: Number(f[1]),
        parziale: Number(parziale), fattoreCampo: Number(fattoreCampo) || 0,
        modificatori, totale: Number(totale), gol: Number(gol) || 0,
        ricostruito: !!effettivi, senzaVoti,
        giocatori,
        rigori: rigoriGol ? { gol: rigoriGol, lista: split(f[f.length - 12 - 3]).map((id) => labels['xg' + id] ?? String(id)), voti: split(f[f.length - 12 - 2]).map(nOrNull) } : null,
        giornata: name.match(/(\d+)\.js$/)?.[1] ? Number(name.match(/(\d+)\.js$/)[1]) : m.gio,
      });
    }
  }
  if (discordanti) warnings.push(`tabellini: ${discordanti} su ${controllati} col totale diverso dal calendario`);
  if (senzaTabellino) warnings.push(`tabellini: ${senzaTabellino} su ${controllati} senza voti nel backup (mostrati come non disponibili)`);
  if (nonRicostruiti) warnings.push(`tabellini: ${nonRicostruiti} su ${controllati} con formazione non ricostruibile (mostrati senza evidenziare gli undici)`);
  return out;
}

/** Il campionato è il girone con più squadre e più giornate. */
function pickCampionato(classifiche) {
  const camp = classifiche.filter((c) => /campionato/i.test(c.comp));
  const pool = camp.length ? camp : classifiche;
  return pool.slice().sort((a, b) => b.righe.length - a.righe.length || b.giornate - a.giornate)[0] ?? null;
}

function buildStats(matches, campionato) {
  const inc = campionato ? matches.filter((m) => m.gironeId === campionato.gironeId && m.giocata && !m.riposo) : [];
  // fp = fantapunti (col modificatore, quelli che decidono i gol);
  // punti = punteggio normale, senza modificatore.
  const perf = inc.flatMap((m) => [
    { squadra: m.casa, avv: m.ospite, gio: m.gio, fp: m.fp, punti: m.fpBase, gol: m.golCasa, casa: true },
    { squadra: m.ospite, avv: m.casa, gio: m.gio, fp: m.fpAvv, punti: m.fpBaseAvv, gol: m.golOspite, casa: false },
  ]).filter((p) => p.fp != null);
  const golTot = inc.reduce((s, m) => s + m.golCasa + m.golOspite, 0);
  return {
    partite: inc.length,
    golTotali: golTot,
    mediaGol: inc.length ? +(golTot / inc.length).toFixed(2) : 0,
    vittorieCasa: inc.filter((m) => m.golCasa > m.golOspite).length,
    pareggi: inc.filter((m) => m.golCasa === m.golOspite).length,
    vittorieFuori: inc.filter((m) => m.golCasa < m.golOspite).length,
    topPunteggi: perf.slice().sort((a, b) => b.fp - a.fp).slice(0, 10),
    flopPunteggi: perf.slice().sort((a, b) => a.fp - b.fp).slice(0, 10),
    risultatiLarghi: inc.slice()
      .sort((a, b) => Math.abs(b.golCasa - b.golOspite) - Math.abs(a.golCasa - a.golOspite) || (b.golCasa + b.golOspite) - (a.golCasa + a.golOspite))
      .slice(0, 10)
      .map((m) => ({
        gio: m.gio, casa: m.casa, ospite: m.ospite, golCasa: m.golCasa, golOspite: m.golOspite,
        fpCasa: m.fp, fpOspite: m.fpAvv, puntiCasa: m.fpBase, puntiOspite: m.fpBaseAvv,
      })),
  };
}

/** Un girone è la finale vera solo se non è una semifinale o un turno precedente. */
const isFinale = (nome) => /final/i.test(nome) && !/semi|quarti|ottavi|sedicesimi/i.test(nome);

/** Vincitori: campionato = 1º del girone principale; coppe = 1º del girone "Finale". */
function buildAlbo(classifiche, matches) {
  const out = [];
  const camp = pickCampionato(classifiche);
  if (camp?.righe.length) {
    out.push({ competizione: camp.comp || 'Campionato', vincitore: camp.righe[0].nome, allenatore: camp.righe[0].allenatore, dettaglio: `${camp.righe[0].pt} pt`, tipo: 'campionato' });
  }
  const finali = classifiche
    .filter((c) => isFinale(c.girone) && c.gironeId !== camp?.gironeId)
    .sort((a, b) => a.compId - b.compId);
  for (const f of finali) {
    if (!f.righe.length) continue;
    const finale = matches.find((m) => m.gironeId === f.gironeId && m.giocata && !m.riposo);
    out.push({
      competizione: f.comp || f.girone,
      vincitore: f.righe[0].nome,
      allenatore: f.righe[0].allenatore,
      dettaglio: finale ? `${finale.casa} ${finale.golCasa}-${finale.golOspite} ${finale.ospite}` : `${f.righe[0].pt} pt`,
      tipo: 'coppa',
    });
  }
  return out;
}
