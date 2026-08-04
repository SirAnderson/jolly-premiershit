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

fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.json')) fs.unlinkSync(path.join(outDir, f));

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
  const idBase = s.id;
  let id = idBase, n = 2;
  while (index.some((x) => x.id === id)) id = `${idBase}-${n++}`;
  s.id = id;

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
const aliasMap = new Map();
for (const u of franchigie.unioni ?? []) for (const n of u.nomi ?? []) aliasMap.set(n, u.franchigia);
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
    (franchigie.unioni ?? []).map((u) => u.nomi.join(' = ')).join(' · '));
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
    franchigie: (franchigie.unioni ?? []).map((u) => ({ franchigia: u.franchigia, nomi: u.nomi, motivo: u.motivo ?? '' })),
  }, null, 1),
);

console.log(`\n${index.length} stagion${index.length === 1 ? 'e' : 'i'} → ${path.relative(repo, outDir)}`);
if (problemi) console.log(`${problemi} avviso/i da controllare (sopra).`);
else console.log('Nessun avviso: tutte le classifiche del file coincidono col ricalcolo dagli incontri.');
