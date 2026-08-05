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
import { stagioniConSquadre, ricostruisci, presidentiStorico, correggiAlbo } from './continuita.mjs';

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

// Conoscenza che i backup non contengono, messa a mano da chi c'era: soprannomi
// diversi della stessa persona, presidenti mancanti, nomi di squadra dell'era
// pre-archivio, righe dell'albo da scartare o da correggere. Serve già durante il
// parsing delle stagioni, quindi si legge per prima.
let correzioni = {};
const cFile = path.join(repo, 'correzioni.json');
if (fs.existsSync(cFile)) {
  try { correzioni = JSON.parse(fs.readFileSync(cFile, 'utf8')); }
  catch (e) { console.error(`⚠ correzioni.json non valido (${e.message}): ignorato`); }
}

/**
 * Presidenti corretti a mano. I backup registrano una sola stringa per stagione e
 * a volte è incompleta (un co-presidente aggiunto tardi). La stringa originale
 * resta nel JSON come `allenatoreBackup`, così la correzione è verificabile.
 */
const presidentiCorretti = new Map(
  (correzioni.presidentiSquadra ?? []).map((c) => [c.squadra, c]),
);
let correzioniApplicate = 0;
function correggiPresidenti(s) {
  const applica = (obj) => {
    const c = presidentiCorretti.get(obj.nome);
    if (!c) return;
    if (c.anni && !c.anni.includes(s.anno)) return;
    if (obj.allenatore === c.presidenti) return;
    obj.allenatoreBackup = obj.allenatore;
    obj.allenatore = c.presidenti;
    correzioniApplicate++;
  };
  for (const t of s.squadre) applica(t);
  for (const cl of s.classifiche) for (const r of cl.righe) applica(r);
}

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
  correggiPresidenti(s);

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

// Le stagioni servono più volte qui sotto: si leggono una volta sola.
const pieni = new Map(index.map((s) => [s.id, JSON.parse(fs.readFileSync(path.join(outDir, `${s.id}.json`), 'utf8'))]));

// ---------------------------------------------------------------------------
// Continuità delle franchigie, ricostruita dai presidenti stagione per stagione.
// Copre anche l'era pre-archivio: l'albo interno ai backup vecchi riporta le
// classifiche complete con i presidenti dal 2009 al 2014 (manca il 2011).
// È questa ricostruzione a definire l'identità delle squadre in tutto il sito.
// ---------------------------------------------------------------------------
const archivioPerContinuita = [...index].reverse().map((s) => {
  const full = pieni.get(s.id);
  const camp = full.classifiche.find((c) => c.gironeId === full.campionatoGironeId);
  return { id: full.id, anno: full.anno, stagione: full.stagione, righe: camp?.righe ?? [] };
});
// Righe dell'albo di tutti gli export, deduplicate e poi corrette una volta sola:
// le usano sia la ricostruzione delle franchigie sia il palmarès.
const alboGrezzo = new Map();
for (const s of index) {
  for (const r of pieni.get(s.id).alboStorico ?? []) {
    alboGrezzo.set([r.anno, r.stagione, r.competizione, r.posizione, r.squadra].join('|'), r);
  }
}
const alboRighe = correggiAlbo([...alboGrezzo.values()], correzioni);

const stagioniContinuita = stagioniConSquadre(archivioPerContinuita, alboRighe, correzioni);
const { catene, passaggi, buchi } = ricostruisci(stagioniContinuita);
const presidenti = presidentiStorico(stagioniContinuita, correzioni);

if ((correzioni.presidenti ?? []).length || (correzioni.nomiSquadra ?? []).length) {
  console.log('\nCorrezioni manuali applicate (correzioni.json):');
  for (const p of correzioni.presidenti ?? []) console.log(`  · ${p.canonico} = ${(p.alias ?? []).join(', ')}`);
  for (const nsq of correzioni.nomiSquadra ?? []) console.log(`  · ${nsq.anno}: "${nsq.albo}" → "${nsq.nome}"`);
  for (const x of correzioni.alboScarta ?? []) console.log(`  · scartata la riga d'albo ${x.anno} stagione ${x.stagione}`);
  for (const x of correzioni.alboPosizioni ?? []) console.log(`  · ${x.anno} ${x.competizione}: ${x.squadra} al posto ${x.posizione}`);
  for (const x of correzioni.presidentiSquadra ?? []) console.log(`  · ${x.squadra}: presidenti "${x.presidenti}" in ogni stagione`);
  if (correzioniApplicate) console.log(`  → ${correzioniApplicate} righe di presidenti riscritte nei dati generati`);
}

// Unioni derivate dalle catene: ogni catena è una franchigia, il nome attuale è
// quello dell'ultima stagione. franchigie.json resta come override manuale per i
// casi che la ricostruzione non può risolvere (per esempio stagioni mancanti).
const unioniDerivate = catene
  .filter((c) => c.exNomi.length)
  .map((c) => ({
    franchigia: c.nome,
    nomi: [...c.exNomi, c.nome],
    motivo: `ricostruzione dai presidenti, ${c.dal} → ${c.al}`,
    derivata: true,
  }));

let override = { unioni: [] };
const fFile = path.join(repo, 'franchigie.json');
if (fs.existsSync(fFile)) {
  try { override = JSON.parse(fs.readFileSync(fFile, 'utf8')); }
  catch (e) { console.error(`⚠ franchigie.json non valido (${e.message}): ignorato`); }
}
const nomiInOverride = new Set((override.unioni ?? []).flatMap((u) => u.nomi ?? []));
const unioni = [
  ...(override.unioni ?? []),
  // una derivata cade solo se un override rivendica uno dei suoi nomi
  ...unioniDerivate.filter((u) => !u.nomi.some((n) => nomiInOverride.has(n))),
];

// Validazione: due nomi possono essere la stessa franchigia solo se non hanno mai
// giocato nella stessa stagione. Un'unione che non passa il controllo viene
// scartata e segnalata, invece di falsare in silenzio palmares e all-time.
const squadrePerStagione = index.map((s) => ({ anno: s.anno, nomi: new Set(pieni.get(s.id).squadre.map((t) => t.nome)) }));
const unioniValide = [];
for (const u of unioni) {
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

const forzate = unioniValide.filter((u) => !u.derivata);
console.log(`\nFranchigie: ${unioniValide.length} unioni su ${catene.length} squadre ` +
  `(${unioniValide.length - forzate.length} dalla ricostruzione` +
  (forzate.length ? `, ${forzate.length} forzate da franchigie.json` : '') + ')');
for (const u of unioniValide) {
  console.log(`  ${u.derivata ? '·' : '⚑'} ${u.nomi.join(' → ')}`);
}
console.log(`Continuità: ${catene.length} squadre su ${stagioniContinuita.length} stagioni ` +
  `(${stagioniContinuita[0].etichetta} → ${stagioniContinuita[stagioniContinuita.length - 1].etichetta}), ` +
  `${passaggi.filter((p) => p.tipo === 'rinomina').length} cambi di nome, ` +
  `${passaggi.filter((p) => p.tipo === 'passaggio').length} passaggi di mano` +
  (buchi.length ? `, manca ${buchi.map((b) => `${b.da}→${b.a}`).join(', ')}` : ''));

// Albo d'oro e classifica all-time aggregati su tutte le stagioni
const alltime = new Map();
for (const s of index) {
  const full = pieni.get(s.id);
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
// Albo storico: piazzamenti registrati nei backup per stagioni che non sono in
// archivio (la lega esisteva prima). I nomi sono quelli dell'epoca; entrano nel
// palmares solo se franchigie.json li riconduce a una squadra di oggi.
const annoMinArchivio = Math.min(...index.map((s) => annoInizio(s)).filter(Boolean));
const storicoMap = new Map();
for (const r of alboRighe) {
  if (!r.anno || r.anno >= annoMinArchivio) continue; // evita sovrapposizioni con l'archivio
  storicoMap.set(`${r.anno}|${r.stagione}|${r.competizione}|${r.posizione}|${r.squadra}`, r);
}
// Una squadra dell'era pre-archivio si riconduce a una di oggi tramite
// franchigie.json oppure, banalmente, perché porta lo stesso nome.
const nomiOdierni = new Set([...alltime.keys()]);
const franchigiaStorica = (nome) => aliasMap.get(nome) ?? (nomiOdierni.has(nome) ? nome : null);

const storico = [...storicoMap.values()]
  .map((r) => ({ ...r, franchigia: franchigiaStorica(r.squadra) }))
  .sort((a, b) => b.anno - a.anno || a.competizione.localeCompare(b.competizione) || a.posizione - b.posizione);
const storicoVittorie = new Map();
for (const r of storico.filter((x) => x.posizione === 1)) {
  const t = storicoVittorie.get(r.squadra) ?? { squadra: r.squadra, franchigia: r.franchigia, per: {}, totale: 0 };
  // Solo l'anno: il campo `stagione` dell'albo è il contatore delle stagioni
  // della lega (2009 = 1 … 2014 = 6), non un secondo campionato nello stesso anno.
  (t.per[r.competizione] ??= []).push({ anno: r.anno, stagione: r.stagione });
  t.totale++;
  storicoVittorie.set(r.squadra, t);
}

// I titoli pre-archivio entrano nel palmares quando franchigie.json li riconduce
// a una squadra di oggi. Quelli non ricondotti restano col nome dell'epoca.
for (const r of storico.filter((x) => x.posizione === 1)) {
  const k = r.franchigia ?? r.squadra;
  if (!ordineComp.includes(r.competizione)) ordineComp.push(r.competizione);
  const t = palmares.get(k) ?? { nome: k, exNomi: [], per: {}, totale: 0 };
  if (r.squadra !== k && !t.exNomi.includes(r.squadra)) t.exNomi.push(r.squadra);
  (t.per[r.competizione] ??= []).push({
    anno: String(r.anno),
    come: r.squadra,
    dettaglio: r.punti ? `${r.punti} pt` : '',
    preArchivio: true,
  });
  t.totale++;
  palmares.set(k, t);
}
// Coppe europee: le competizioni inter-lega contro la Zibelliga non sono nei
// backup (le avversarie stanno in altre leghe), quindi i vincitori vengono da
// coppe-europee.json, dichiarato a mano dalla lega. Contano solo le vittorie
// Premiershit: la regola di esclusione è documentata nel file stesso.
const ORDINE_EUROPEE = ['Champions League', 'Europa League', 'Supercoppa Europea', 'Coppa Intercontinentale'];
const europeeRighe = new Map(); // etichetta anno → { anno, per }
const euFile = path.join(repo, 'coppe-europee.json');
if (fs.existsSync(euFile)) {
  let europee = null;
  try { europee = JSON.parse(fs.readFileSync(euFile, 'utf8')); }
  catch (e) { console.error(`⚠ coppe-europee.json non valido (${e.message}): ignorato`); }
  if (europee?.vittorie?.length) {
    console.log('\nCoppe europee (coppe-europee.json, solo vittorie Premiershit):');
    for (const v of europee.vittorie) {
      const franchigia = v.franchigia ?? franchigiaDi(v.squadra);
      if (v.giaNellAlboInterno) {
        console.log(`  · ${v.competizione} ${v.stagione} (${v.squadra}): già nell'albo interno, non contata due volte`);
        continue;
      }
      const inizio = Number(v.stagione.slice(0, 4));
      const s = index.find((x) => x.anno === v.stagione);
      // etichetta coerente con l'albo: annata se la stagione esiste (o esisterà),
      // anno secco per l'era pre-archivio.
      const etichetta = s ? s.anno : inizio < annoMinArchivio ? String(inizio) : v.stagione;
      const dettaglio = [v.nota, franchigia !== v.squadra ? `oggi ${franchigia}` : ''].filter(Boolean).join(' · ');

      const t = palmares.get(franchigia) ?? { nome: franchigia, exNomi: [], per: {}, totale: 0 };
      if (v.squadra !== franchigia && !t.exNomi.includes(v.squadra)) t.exNomi.push(v.squadra);
      (t.per[v.competizione] ??= []).push({
        anno: etichetta,
        ...(s ? { id: s.id } : {}),
        come: v.squadra,
        dettaglio: v.nota ?? '',
        ...(inizio < annoMinArchivio ? { preArchivio: true } : {}),
        europea: true,
      });
      t.totale++;
      palmares.set(franchigia, t);

      const riga = europeeRighe.get(etichetta) ?? { anno: etichetta, per: {} };
      riga.per[v.competizione] = { vincitore: v.squadra, franchigia, dettaglio };
      europeeRighe.set(etichetta, riga);
      console.log(`  · ${v.competizione} ${v.stagione}: ${v.squadra}${franchigia !== v.squadra ? ` (oggi ${franchigia})` : ''}${s ? '' : inizio < annoMinArchivio ? ' [pre-archivio]' : ' [stagione non in archivio]'}`);
    }
    console.log('  · le vittorie Zibelliga e Castellina del documento restano fuori (regola nel file)');
    for (const comp of ORDINE_EUROPEE) {
      if (!ordineComp.includes(comp) && [...palmares.values()].some((t) => t.per[comp])) ordineComp.push(comp);
    }
  }
}
for (const t of palmares.values()) {
  for (const comp of Object.keys(t.per)) {
    // Prima le annate recenti: gli anni pre-archivio sono numeri secchi.
    t.per[comp].sort((a, b) => String(b.anno).localeCompare(String(a.anno), 'it'));
  }
}
// Ordine di partenza: campionati vinti, poi trofei totali.
const campionatoComp = ordineComp.find((c) => /campionato/i.test(c)) ?? ordineComp[0];
const palmaresRows = [...palmares.values()]
  .map((t) => ({ ...t, stagioni: alltime.get(t.nome)?.stagioni ?? null }))
  .sort((a, b) => (b.per[campionatoComp]?.length ?? 0) - (a.per[campionatoComp]?.length ?? 0) ||
    b.totale - a.totale ||
    a.nome.localeCompare(b.nome, 'it'));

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
    // Righe delle coppe europee per l'albo d'oro: la vista le fonde nelle righe
    // di stagione esistenti (per etichetta) e crea righe nuove per le annate
    // non ancora in archivio (es. 2025/26).
    europee: {
      competizioni: ORDINE_EUROPEE.filter((c) => [...europeeRighe.values()].some((r) => r.per[c])),
      righe: [...europeeRighe.values()].sort((a, b) => String(b.anno).localeCompare(String(a.anno), 'it')),
    },
    continuita: {
      stagioni: stagioniContinuita.map((s) => ({ etichetta: s.etichetta, anno: s.anno, fonte: s.fonte })),
      catene: catene.map((c) => ({
        nome: c.nome, exNomi: c.exNomi, dal: c.dal, al: c.al, stagioni: c.stagioni, attiva: c.attiva,
        presidenti: c.presidentiStorici,
        tappe: c.tappe.map((t) => ({ etichetta: t.etichetta, nome: t.nome, allenatore: t.allenatore, passaggio: !!t.passaggio, fonte: t.fonte, nomeAlbo: t.nomeAlbo })),
      })),
      passaggi,
      presidenti,
      buchi,
      forzate: forzate.map((u) => ({ franchigia: u.franchigia, nomi: u.nomi, motivo: u.motivo ?? '' })),
    },
    storico: {
      finoAl: annoMinArchivio ? annoMinArchivio - 1 : null,
      // Vincitori raggruppati per stagione, per completare l'albo d'oro.
      righe: (() => {
        const per = new Map();
        for (const r of storico.filter((x) => x.posizione === 1)) {
          const k = `${r.anno}|${r.stagione}`;
          const riga = per.get(k) ?? { anno: r.anno, stagione: r.stagione, per: {} };
          riga.per[r.competizione] = {
            squadra: r.squadra, franchigia: r.franchigia, punti: r.punti,
            corretta: !!r.posizioneCorretta, incompleta: !!r.classificaIncompleta,
          };
          per.set(k, riga);
        }
        return [...per.values()].sort((a, b) => b.anno - a.anno || b.stagione - a.stagione);
      })(),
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
