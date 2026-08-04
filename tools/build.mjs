#!/usr/bin/env node
/**
 * Genera i JSON del sito a partire dalle cartelle-stagione dei backup FMS.
 *
 *   node tools/build.mjs                 # cerca in ./seasons e nelle cartelle sorelle del repo
 *   node tools/build.mjs C:/backup/js_*  # oppure percorsi espliciti
 *
 * Output: docs/data/index.json + docs/data/<id>.json (uno per stagione)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSeasonDirs, parseSeason } from './fms-parse.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const outDir = path.join(repo, 'docs', 'data');

const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const roots = args.length ? args : [path.join(repo, 'seasons'), path.resolve(repo, '..')];

const dirs = findSeasonDirs(roots);
if (!dirs.length) {
  console.error('Nessuna cartella-stagione trovata (cerco cartelle che contengano fmsLegaDati.js).');
  console.error('Cercato in:\n  ' + roots.map((r) => path.resolve(r)).join('\n  '));
  process.exit(1);
}

// I tabellini stanno in file separati per giornata: sono il grosso dei dati e
// vengono scaricati solo quando si apre una singola partita.
const tabDir = path.join(outDir, 'tabellini');
fs.mkdirSync(tabDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(outDir, f));
for (const f of fs.readdirSync(tabDir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(tabDir, f));

const index = [];
let problemi = 0;

for (const dir of dirs) {
  let s;
  try {
    s = parseSeason(dir);
  } catch (err) {
    problemi++;
    console.error(`✗ ${path.basename(dir)}: ${err.message}`);
    continue;
  }
  // Due cartelle diverse per la stessa annata (es. lo stesso backup estratto in
  // due posti): ne teniamo una sola invece di generare un doppione silenzioso.
  const gia = index.find((x) => x.id === s.id);
  if (gia) {
    problemi++;
    console.log(`↷ ${path.basename(dir)}: annata ${s.anno} già caricata da ${gia.cartella}, cartella ignorata`);
    continue;
  }
  const id = s.id;

  // Tabellini fuori dal file di stagione, uno per giornata.
  const tabellini = s.tabellini ?? [];
  delete s.tabellini;
  const perGiornata = new Map();
  for (const t of tabellini) {
    if (!perGiornata.has(t.gio)) perGiornata.set(t.gio, []);
    perGiornata.get(t.gio).push(t);
  }
  for (const [gio, righe] of perGiornata) {
    fs.writeFileSync(path.join(tabDir, `${id}-${gio}.json`), JSON.stringify(righe));
  }
  s.tabelliniGiornate = [...perGiornata.keys()].sort((a, b) => a - b);

  fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(s));

  const camp = s.classifiche.find((c) => c.gironeId === s.campionatoGironeId);
  index.push({
    id,
    lega: s.lega,
    stagione: s.stagione,
    anno: s.anno,
    cartella: s.cartella,
    squadre: s.squadre.length,
    giornate: camp?.giornate ?? 0,
    campione: camp?.righe?.[0]?.nome ?? null,
    albo: s.albo,
  });

  const kb = (fs.statSync(path.join(outDir, `${id}.json`)).size / 1024).toFixed(0);
  console.log(
    `✓ ${String(s.anno ?? id).padEnd(9)} st.${String(s.stagione ?? '?').padStart(2)}  ` +
    `${String(s.squadre.length).padStart(2)} squadre  ${String(camp?.giornate ?? 0).padStart(2)} giornate  ` +
    `${String(s.calendario.length).padStart(3)} incontri  ${String(s.rose.reduce((a, r) => a + r.giocatori.length, 0)).padStart(3)} tesserati  ` +
    `${kb.padStart(4)} kB  · fp ${s.fantapuntiUfficiali}  · classifica da ${camp?.fonte ?? '?'}`,
  );
  if (s.warnings.length) {
    problemi += s.warnings.length;
    for (const w of s.warnings) console.log(`    ⚠ ${w}`);
  }
}

// Ordinamento per annata: il campo `stagione` dei backup non è affidabile
// (es. 2020/21 e 2021/22 dichiarano entrambi stagione=12).
const annoInizio = (s) => Number(String(s.anno ?? '').slice(0, 4)) || 0;
index.sort((a, b) => annoInizio(b) - annoInizio(a) || String(b.id).localeCompare(String(a.id)));

// Franchigie: unione dei nomi che indicano la stessa squadra tra stagioni diverse.
// Mappa esplicita e modificabile (franchigie.json), mai euristiche silenziose.
let franchigie = { unioni: [] };
const fFile = path.join(repo, 'franchigie.json');
if (fs.existsSync(fFile)) {
  try { franchigie = JSON.parse(fs.readFileSync(fFile, 'utf8')); }
  catch (e) { console.error(`⚠ franchigie.json non valido (${e.message}): ignorato`); }
}
// Validazione: due nomi possono essere la stessa franchigia solo se non hanno mai
// giocato nella stessa stagione. Un'unione che non passa il controllo viene
// scartata e segnalata, invece di falsare in silenzio palmares e all-time.
const squadrePerStagione = index.map((s) => {
  const full = JSON.parse(fs.readFileSync(path.join(outDir, `${s.id}.json`), 'utf8'));
  return { anno: s.anno, nomi: new Set(full.squadre.map((t) => t.nome)) };
});
const unioniValide = [];
for (const u of franchigie.unioni ?? []) {
  const nomi = u.nomi ?? [];
  const scontri = squadrePerStagione
    .filter((st) => nomi.filter((n) => st.nomi.has(n)).length > 1)
    .map((st) => st.anno);
  if (scontri.length) {
    problemi++;
    console.error(`⚠ unione scartata: ${nomi.join(' = ')} — compaiono insieme in ${scontri.join(', ')}`);
    continue;
  }
  unioniValide.push(u);
}

const aliasMap = new Map();
for (const u of unioniValide) for (const n of u.nomi ?? []) aliasMap.set(n, u.franchigia);
const franchigiaDi = (nome) => aliasMap.get(nome) ?? nome;

// Albo d'oro e classifica all-time aggregati su tutte le stagioni
const alltime = new Map();
for (const s of index) {
  const full = JSON.parse(fs.readFileSync(path.join(outDir, `${s.id}.json`), 'utf8'));
  const camp = full.classifiche.find((c) => c.gironeId === full.campionatoGironeId);
  if (!camp) continue;
  camp.righe.forEach((r) => {
    const k = franchigiaDi(r.nome);
    const t = alltime.get(k) ?? {
      nome: k, allenatore: r.allenatore, exNomi: [], stagioni: 0, pt: 0, g: 0, v: 0, n: 0, p: 0,
      gf: 0, gs: 0, totFp: 0, titoli: 0, coppe: 0, podi: 0, ultimi: 0, posizioni: [],
    };
    t.allenatore = r.allenatore || t.allenatore;
    if (r.nome !== k && !t.exNomi.includes(r.nome)) t.exNomi.push(r.nome);
    t.stagioni++; t.pt += r.pt; t.g += r.g; t.v += r.v; t.n += r.n; t.p += r.p;
    t.gf += r.gf; t.gs += r.gs; t.totFp += r.totFp ?? 0;
    if (r.pos === 1) t.titoli++;
    if (r.pos <= 3) t.podi++;
    if (r.pos === camp.righe.length) t.ultimi++;
    t.posizioni.push({ stagione: full.stagione, anno: full.anno, pos: r.pos, nome: r.nome });
    alltime.set(k, t);
  });
  for (const a of full.albo.filter((x) => x.tipo === 'coppa')) {
    const t = alltime.get(franchigiaDi(a.vincitore));
    if (t) t.coppe++;
  }
}
if (aliasMap.size) {
  console.log(`\nFranchigie unite (da franchigie.json): ` +
    unioniValide.map((u) => u.nomi.join(' = ')).join(' · '));
}
// Palmares: vittorie per franchigia e competizione, con gli anni di ogni titolo.
const ordineComp = [];
const palmares = new Map();
for (const s of index) {
  for (const a of s.albo ?? []) {
    if (!ordineComp.includes(a.competizione)) ordineComp.push(a.competizione);
    const k = franchigiaDi(a.vincitore);
    const t = palmares.get(k) ?? { nome: k, exNomi: [], per: {}, totale: 0 };
    if (a.vincitore !== k && !t.exNomi.includes(a.vincitore)) t.exNomi.push(a.vincitore);
    (t.per[a.competizione] ??= []).push({ anno: s.anno, id: s.id, come: a.vincitore, dettaglio: a.dettaglio });
    t.totale++;
    palmares.set(k, t);
  }
}
// Squadre senza titoli: compaiono comunque, a zero.
for (const t of alltime.values()) {
  if (!palmares.has(t.nome)) palmares.set(t.nome, { nome: t.nome, exNomi: t.exNomi, per: {}, totale: 0 });
}
const palmaresRows = [...palmares.values()]
  .map((t) => ({ ...t, stagioni: alltime.get(t.nome)?.stagioni ?? null }))
  .sort((a, b) => b.totale - a.totale ||
    (b.per[ordineComp[0]]?.length ?? 0) - (a.per[ordineComp[0]]?.length ?? 0) ||
    a.nome.localeCompare(b.nome, 'it'));

// Albo storico: piazzamenti registrati nei backup per stagioni che non sono in
// archivio (la lega esisteva prima). Nomi di squadra e competizioni sono quelli
// dell'epoca, quindi restano separati dal palmares moderno: nessuna fusione.
const annoMinArchivio = Math.min(...index.map((s) => annoInizio(s)).filter(Boolean));
const storicoMap = new Map();
for (const s of index) {
  const full = JSON.parse(fs.readFileSync(path.join(outDir, `${s.id}.json`), 'utf8'));
  for (const r of full.alboStorico ?? []) {
    if (!r.anno || r.anno >= annoMinArchivio) continue; // evita sovrapposizioni con l'archivio
    storicoMap.set(`${r.anno}|${r.stagione}|${r.competizione}|${r.posizione}|${r.squadra}`, r);
  }
}
const storico = [...storicoMap.values()].sort((a, b) => b.anno - a.anno || a.competizione.localeCompare(b.competizione) || a.posizione - b.posizione);
const storicoVittorie = new Map();
for (const r of storico.filter((x) => x.posizione === 1)) {
  const t = storicoVittorie.get(r.squadra) ?? { squadra: r.squadra, per: {}, totale: 0 };
  // Nei primi anni si giocavano due stagioni per anno solare: va indicata.
  (t.per[r.competizione] ??= []).push({ anno: r.anno, stagione: r.stagione });
  t.totale++;
  storicoVittorie.set(r.squadra, t);
}

const allTimeRows = [...alltime.values()].map((t) => ({
  ...t,
  dr: t.gf - t.gs,
  mediaPt: t.g ? +(t.pt / t.g).toFixed(2) : 0,
  mediaFp: t.g ? +(t.totFp / t.g).toFixed(3) : 0,
  posMedia: t.posizioni.length ? +(t.posizioni.reduce((s, p) => s + p.pos, 0) / t.posizioni.length).toFixed(2) : null,
})).sort((a, b) => b.mediaPt - a.mediaPt || b.pt - a.pt);

fs.writeFileSync(
  path.join(outDir, 'index.json'),
  JSON.stringify({
    generato: new Date().toISOString(),
    lega: index[0]?.lega ?? 'Lega',
    stagioni: index,
    allTime: allTimeRows,
    palmares: { competizioni: ordineComp, righe: palmaresRows },
    storico: {
      finoAl: annoMinArchivio ? annoMinArchivio - 1 : null,
      vittorie: [...storicoVittorie.values()].sort((a, b) => b.totale - a.totale || a.squadra.localeCompare(b.squadra, 'it')),
      competizioni: [...new Set(storico.filter((r) => r.posizione === 1).map((r) => r.competizione))].sort(),
      piazzamenti: storico,
    },
    franchigie: unioniValide.map((u) => ({ franchigia: u.franchigia, nomi: u.nomi, motivo: u.motivo ?? '' })),
  }, null, 1),
);

console.log(`\n${index.length} stagion${index.length === 1 ? 'e' : 'i'} → ${path.relative(repo, outDir)}`);
if (problemi) console.log(`${problemi} avviso/i da controllare (sopra).`);
else console.log('Nessun avviso: tutte le classifiche del file coincidono col ricalcolo dagli incontri.');
