#!/usr/bin/env node
/**
 * Genera docs/top-manager.json: la classifica del Miglior Fantamister, cioè quanti
 * fantapunti ogni allenatore ha lasciato per strada schierando la formazione.
 *
 *   node tools/top-manager.mjs
 *
 * Per ogni squadra e ogni giornata di campionato:
 *
 *   realizzati  la somma dei fantavoti degli undici che hanno contato, SENZA modificatori
 *   potenziali  il miglior undici che quella rosa poteva schierare: si prendono TUTTI i
 *               giocatori che hanno preso voto — titolari, panchina e tribuna — e si cerca
 *               la somma più alta su qualunque modulo con 3-6 difensori, 3-6 centrocampisti
 *               e 1-3 attaccanti. Un posto che la rosa non riesce a coprire vale 0.
 *   voti        quanti giocatori della rosa hanno preso voto (la riserva d'ufficio non è
 *               un giocatore e non conta)
 *   scarto      |potenziali − realizzati|, i punti lasciati sul tavolo
 *
 * La classifica è Σscarto / Σvoti: punti persi per ogni voto che avevi a disposizione.
 * Più basso è meglio. Si divide per i voti perché una giornata con mezza rosa a riposo
 * offre meno scelte, e sbagliarla pesa meno di sbagliarne una con tutti in campo.
 *
 * Fonti, in ordine di autorità:
 *  1. `Top Manager/TopManagerDati<N>.php` — i dati veri di FMS, se ci sono per quella
 *     stagione: sono quelli che la lega ha visto sul sito, e vincono sempre.
 *  2. il ricalcolo dai tabellini di docs/data/.
 *
 * Il ricalcolo è stato validato contro i dati veri del 2025/26: sulle 326 righe su 360 in
 * cui archivio e FMS partono dagli stessi voti, i potenziali coincidono 325 volte. Le
 * righe che divergono stanno tutte sulle giornate 16 e 24, dove il backup dell'archivio
 * ha meno voti di quanti ne avesse FMS. Questo file dichiara quale fonte ha usato e, dove
 * ha entrambe, quanto distano.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const leggi = (...p) => JSON.parse(fs.readFileSync(path.join(repo, ...p), 'utf8'));

const avvisi = [];
const nota = (m) => { avvisi.push(m); console.log(`  ⚠ ${m}`); };

/* ------------------------------------------------------------ la metrica */

// Nei tabellini il ruolo codifica anche la zona del campo:
//   1-4 titolari · 5-8 panchina · −5…−8 tribuna · −1…−4 titolari sostituiti · 0 riserva d'ufficio
// Il reparto è sempre |ruolo| ridotto a 1-4: 1 portiere, 2 difensore, 3 centrocampista, 4 attaccante.
const reparto = (r) => ((Math.abs(r) - 1) % 4) + 1;
const haVoto = (g) => g.voto != null && g.ruolo !== 0;

const MODULI = [];
for (let d = 3; d <= 6; d++) {
  for (let c = 3; c <= 6; c++) { const a = 10 - d - c; if (a >= 1 && a <= 3) MODULI.push([d, c, a]); }
}

/** Il miglior undici componibile con chi ha preso voto. Posti scoperti = 0 punti. */
function migliorUndici(giocatori) {
  const per = { 1: [], 2: [], 3: [], 4: [] };
  for (const g of giocatori) if (haVoto(g)) per[reparto(g.ruolo)].push(g.fantavoto);
  for (const k of Object.keys(per)) per[k].sort((a, b) => b - a);
  const somma = (r, n) => per[r].slice(0, n).reduce((a, b) => a + b, 0);
  let punti = null; let modulo = null;
  for (const [d, c, a] of MODULI) {
    const v = (per[1][0] ?? 0) + somma(2, d) + somma(3, c) + somma(4, a);
    if (punti === null || v > punti) { punti = v; modulo = `${d}-${c}-${a}`; }
  }
  return { punti, modulo };
}

/* ------------------------------------------- i dati veri di FMS, se ci sono */

// array(modulo, idSquadra, squadra, presidenti, voti, scarto/voti, realizzati, potenziali, scarto)
function datiUfficiali() {
  const dir = path.join(repo, 'Top Manager');
  if (!fs.existsSync(dir)) return [];
  const righe = [];
  for (const f of fs.readdirSync(dir).filter((f) => /^TopManagerDati\d+\.php$/.test(f))) {
    const gio = Number(f.match(/\d+/)[0]);
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/\$arrTopManager\[\d+\]\s*=\s*array\(([^)]*)\)/g)) {
      const v = m[1].match(/"[^"]*"|[-\d.]+/g).map((x) => (x.startsWith('"') ? x.slice(1, -1) : Number(x)));
      righe.push({ gio, squadra: v[2], presidenti: v[3], voti: v[4], realizzati: v[6], potenziali: v[7], scarto: v[8] });
    }
  }
  return righe;
}

/* ------------------------------------------------------------- il calcolo */

const index = leggi('docs', 'data', 'index.json');
const ufficiali = datiUfficiali();
console.log(ufficiali.length
  ? `Dati FMS trovati in 'Top Manager/': ${ufficiali.length} righe, giornate ${Math.min(...ufficiali.map((r) => r.gio))}–${Math.max(...ufficiali.map((r) => r.gio))}`
  : "Nessun dato FMS in 'Top Manager/': tutte le stagioni saranno ricalcolate dai tabellini");

const stagioni = [];
for (const meta of index.stagioni) {
  const s = leggi('docs', 'data', `${meta.id}.json`);
  const compCamp = s.competizioni.find((c) => /campionato/i.test(c.nome));
  if (!compCamp) { nota(`${meta.anno}: nessuna competizione 'Campionato', stagione saltata`); continue; }
  const diCampionato = new Set(s.calendario.filter((i) => i.compId === compCamp.id).map((i) => i.id));
  // Le giornate dei tabellini (e dei file FMS) sono quelle di Serie A; il sito mostra
  // l'etichetta della fantagiornata, che parte da 1. Vale anche qui, per coerenza.
  const etichetta = new Map(s.calendario.filter((i) => i.compId === compCamp.id).map((i) => [i.gio, i.label]));
  const nomeSquadra = new Map(s.squadre.map((q) => [q.id, q.nome]));
  const presidente = new Map(s.squadre.map((q) => [q.id, q.allenatore ?? '']));

  // --- ricalcolo dai tabellini
  const calcolate = [];
  let senzaVoti = 0;
  for (const f of fs.readdirSync(path.join(repo, 'docs', 'data', 'tabellini')).filter((f) => f.startsWith(`${meta.id}-`))) {
    for (const t of leggi('docs', 'data', 'tabellini', f)) {
      if (!diCampionato.has(t.incontroId)) continue;
      if (t.senzaVoti) { senzaVoti++; continue; }
      const { punti, modulo } = migliorUndici(t.giocatori);
      calcolate.push({
        gio: t.gio,
        squadra: nomeSquadra.get(t.squadraId) ?? String(t.squadraId),
        realizzati: t.parziale,
        potenziali: punti,
        modulo,
        voti: t.giocatori.filter(haVoto).length,
        scarto: Math.round(Math.abs(punti - t.parziale) * 100) / 100,
      });
    }
  }
  if (!calcolate.length) { nota(`${meta.anno}: nessun tabellino di campionato utilizzabile`); continue; }
  if (senzaVoti) nota(`${meta.anno}: ${senzaVoti} tabellini senza voti esclusi dal calcolo`);

  // --- i dati veri sono di questa stagione? Si riconosce dai realizzati, non si assume.
  const chiave = (r) => `${r.gio}|${r.squadra}`;
  const perChiave = new Map(calcolate.map((r) => [chiave(r), r]));
  const combacianti = ufficiali.filter((u) => {
    const c = perChiave.get(chiave(u));
    return c && Math.abs(c.realizzati - u.realizzati) < 0.001;
  }).length;
  const suoi = ufficiali.length && combacianti / ufficiali.length > 0.8;

  let righe = calcolate;
  let fonte = 'ricalcolo dai tabellini';
  let confronto = null;
  if (suoi) {
    fonte = 'dati FMS';
    confronto = {
      righe: ufficiali.length,
      realizzatiUguali: combacianti,
      potenzialiUguali: ufficiali.filter((u) => {
        const c = perChiave.get(chiave(u));
        return c && Math.abs(c.realizzati - u.realizzati) < 0.001 && Math.abs(c.voti - u.voti) < 0.001
          && Math.abs(c.potenziali - u.potenziali) < 0.001;
      }).length,
      confrontabili: ufficiali.filter((u) => {
        const c = perChiave.get(chiave(u));
        return c && Math.abs(c.realizzati - u.realizzati) < 0.001 && Math.abs(c.voti - u.voti) < 0.001;
      }).length,
    };
    console.log(`  ${meta.anno}: dati FMS (${combacianti}/${ufficiali.length} realizzati coincidono col ricalcolo; ` +
      `sulle ${confronto.confrontabili} righe con gli stessi voti i potenziali coincidono ${confronto.potenzialiUguali} volte)`);
    righe = ufficiali.map((u) => ({
      gio: u.gio, squadra: u.squadra, realizzati: u.realizzati, potenziali: u.potenziali,
      modulo: perChiave.get(chiave(u))?.modulo ?? null, voti: u.voti, scarto: u.scarto,
    }));
  }

  // --- classifica
  const acc = new Map();
  for (const r of righe) {
    if (!acc.has(r.squadra)) acc.set(r.squadra, { squadra: r.squadra, partite: 0, scarto: 0, voti: 0, realizzati: 0, potenziali: 0 });
    const a = acc.get(r.squadra);
    a.partite++; a.scarto += r.scarto; a.voti += r.voti; a.realizzati += r.realizzati; a.potenziali += r.potenziali;
  }
  const idPerNome = new Map(s.squadre.map((q) => [q.nome, q.id]));
  const classifica = [...acc.values()]
    .map((a) => ({
      ...a,
      scarto: Math.round(a.scarto * 10) / 10,
      presidente: presidente.get(idPerNome.get(a.squadra)) ?? '',
      scartoPerVoto: Math.round((a.scarto / a.voti) * 1000) / 1000,
    }))
    .sort((x, y) => x.scartoPerVoto - y.scartoPerVoto)
    .map((r, i) => ({ pos: i + 1, ...r }));

  // --- la giornata migliore e la peggiore della stagione
  const ordinate = [...righe].sort((a, b) => a.scarto / a.voti - b.scarto / b.voti);
  const estremo = (r) => ({
    ...r,
    label: etichetta.get(r.gio) ?? `${r.gio}a`,
    scartoPerVoto: Math.round((r.scarto / r.voti) * 1000) / 1000,
  });

  stagioni.push({
    id: meta.id,
    anno: meta.anno,
    fonte,
    confronto,
    giornate: new Set(righe.map((r) => r.gio)).size,
    classifica,
    migliore: estremo(ordinate[0]),
    peggiore: estremo(ordinate.at(-1)),
  });
}

/* ------------------------------------------------------------- all-time */

// Per franchigia, non per nome: chi prende una squadra ne eredita la storia, e senza
// questo passaggio Real Colizzati e Hellfire F.C. sembrerebbero due squadre diverse.
const franchigia = new Map();
for (const at of index.allTime ?? []) {
  for (const p of at.posizioni ?? []) franchigia.set(`${p.anno}|${p.nome}`, at.nome);
}
const perFranchigia = new Map();
for (const st of stagioni) {
  for (const r of st.classifica) {
    const nome = franchigia.get(`${st.anno}|${r.squadra}`) ?? r.squadra;
    if (!perFranchigia.has(nome)) perFranchigia.set(nome, { squadra: nome, stagioni: 0, partite: 0, scarto: 0, voti: 0, vittorie: 0 });
    const a = perFranchigia.get(nome);
    a.stagioni++; a.partite += r.partite; a.scarto += r.scarto; a.voti += r.voti;
    if (r.pos === 1) a.vittorie++;
  }
}
const allTime = [...perFranchigia.values()]
  .map((a) => ({ ...a, scarto: Math.round(a.scarto * 10) / 10, scartoPerVoto: Math.round((a.scarto / a.voti) * 1000) / 1000 }))
  .sort((x, y) => x.scartoPerVoto - y.scartoPerVoto)
  .map((r, i) => ({ pos: i + 1, ...r }));

/* ------------------------------------------------------------- scrittura */

const out = {
  _generato: 'tools/top-manager.mjs — non modificare a mano',
  metodo: 'Scarto per voto = |potenziali − realizzati| sommato su tutte le giornate di campionato, diviso per i voti validi. '
    + 'I potenziali sono il miglior undici componibile con tutti i giocatori a voto della rosa (titolari, panchina e tribuna), '
    + 'su qualunque modulo con 3-6 difensori, 3-6 centrocampisti e 1-3 attaccanti. Più basso è meglio.',
  verifica: 'Il ricalcolo è validato contro i dati FMS del 2025/26: 325 potenziali su 326 righe confrontabili. '
    + 'Dove i dati FMS esistono sono loro a fare testo.',
  stagioni, // dalla più recente, come l'indice
  allTime,
};

const dest = path.join(repo, 'docs', 'top-manager.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 1));
console.log(`\n${stagioni.length} stagioni → ${path.relative(repo, dest)}`);
console.log(avvisi.length ? `${avvisi.length} avviso/i da controllare (sopra).` : 'Nessun avviso.');
