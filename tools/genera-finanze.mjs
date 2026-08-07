#!/usr/bin/env node
/**
 * Genera docs/finanze.json: il capitale sociale con cui ogni squadra parte la
 * stagione, e i piazzamenti che l'hanno prodotto.
 *
 *   node tools/genera-finanze.mjs
 *
 * Fonti: docs/data/<anno>.json per tutto ciò che l'archivio sa (riporto,
 * campionato, coppe di lega, Miglior Rosa, FantaSfiga) e finanze.json in radice
 * per ciò che non sa (coppe inter-lega, FantaMister). Come per rose-fantagazz,
 * l'output sta in docs/ e non in docs/data/, che il build svuota a ogni run.
 *
 * Vale anche qui la regola del progetto: ogni premio assegnato è confrontato col
 * tariffario, e ciò che non torna viene dichiarato invece che indovinato.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const leggi = (...p) => JSON.parse(fs.readFileSync(path.join(repo, ...p), 'utf8'));

const cfg = leggi('finanze.json');
const index = leggi('docs', 'data', 'index.json');
const tariffario = new Map(cfg.tariffario.map((t) => [t.premio, t]));

// La classifica del Miglior Fantamister: era l'unica delle tre statistiche del
// fantamister che l'archivio non sapesse calcolare, e per questo si trascriveva a mano.
// Ora la calcola tools/top-manager.mjs, che dove ci sono usa i dati veri di FMS.
const topManager = fs.existsSync(path.join(repo, 'docs', 'top-manager.json'))
  ? leggi('docs', 'top-manager.json')
  : null;
if (!topManager) console.log("  ⚠ docs/top-manager.json assente: lancia 'node tools/top-manager.mjs' per il premio FantaMister");

const avvisi = [];
const nota = (m) => { avvisi.push(m); console.log(`  ⚠ ${m}`); };

/** Il girone della finale, non le semifinali: 'Semifinale A' contiene 'finale'. */
const gironeFinale = (s, compId) =>
  s.classifiche.find((c) => c.compId === compId && /^finale$/i.test(c.girone ?? ''));

/** Classifica di una gara secca: 1ª e 2ª riga del girone finale. */
function finalisti(s, nomeComp) {
  const comp = s.competizioni.find((c) => c.nome === nomeComp);
  if (!comp) return [];
  const fin = gironeFinale(s, comp.id);
  if (!fin) { nota(`${s.anno}: ${nomeComp} senza girone 'Finale', premio non assegnato`); return []; }
  return [...fin.righe].sort((a, b) => a.pos - b.pos).slice(0, 2).map((r) => r.nome);
}

/** Le prime `quante` per una metrica della classifica di campionato. */
const testa = (camp, chiave, quante) =>
  [...camp.righe].filter((r) => r[chiave] != null).sort((a, b) => b[chiave] - a[chiave]).slice(0, quante);

const stagioni = cfg.stagioni.map((manuale) => {
  const meta = index.stagioni.find((x) => x.anno === manuale.stagione);
  if (!meta) throw new Error(`stagione ${manuale.stagione} non in archivio: genera prima docs/data/ con tools/build.mjs`);
  const s = leggi('docs', 'data', `${meta.id}.json`);
  const camp = s.classifiche.find((c) => c.gironeId === s.campionatoGironeId);
  if (!camp) throw new Error(`stagione ${manuale.stagione} senza classifica di campionato`);

  console.log(`\n${manuale.stagione} → capitale ${manuale.finanzia}`);

  // Ogni voce è un premio assegnato a una squadra: { premio, pos, mln, squadra }.
  // `squadra: null` = premio che la Premiershit non ha incassato (coppa vinta da
  // una squadra dell'altra lega): resta a tabellone, dichiarato, ma non in cassa.
  const voci = [];
  const assegna = (premio, pos, squadra, extra = {}) => {
    const t = tariffario.get(premio);
    if (!t) { nota(`premio '${premio}' non nel tariffario: ignorato`); return; }
    const mln = t.mln[pos - 1];
    if (mln == null) { nota(`${premio}: nessun importo previsto per il ${pos}° posto`); return; }
    voci.push({ premio, pos, mln, squadra: squadra ?? null, ...extra });
  };

  // --- ciò che l'archivio sa ------------------------------------------------
  for (const r of [...camp.righe].sort((a, b) => a.pos - b.pos)) assegna('Campionato', r.pos, r.nome);
  for (const comp of ['Coppa Jolly', 'Supercoppa Jolly']) {
    finalisti(s, comp).forEach((nome, i) => assegna(comp, i + 1, nome));
  }
  // Miglior Rosa e FantaSfiga: metriche di classifica, non competizioni. Il
  // criterio sta in finanze.json ed è stato validato sul 2024/25.
  testa(camp, 'mediaFpBase', tariffario.get('Miglior Rosa').mln.length)
    .forEach((r, i) => assegna('Miglior Rosa', i + 1, r.nome, { valore: r.mediaFpBase, valoreCome: 'media punti' }));
  testa(camp, 'mediaSubBase', 1)
    .forEach((r, i) => assegna('FantaSfiga', i + 1, r.nome, { valore: r.mediaSubBase, valoreCome: 'media punti degli avversari' }));

  // --- ciò che l'archivio non sa -------------------------------------------
  for (const c of manuale.coppe ?? []) {
    assegna(c.competizione, c.pos, c.squadra, {
      altraLega: c.altraLega ?? null, dettaglio: c.dettaglio ?? '', nota: c.nota ?? '',
    });
  }
  // FantaMister: l'elenco scritto a mano, se c'è, ha la precedenza — è il modo di
  // smentire il calcolo. Altrimenti lo prende dalla classifica Top Manager.
  const quanti = tariffario.get('FantaMister').mln.length;
  if ((manuale.fantaMister ?? []).length) {
    manuale.fantaMister.forEach((nome, i) => assegna('FantaMister', i + 1, nome));
    console.log(`  FantaMister: dall'elenco scritto a mano in finanze.json`);
  } else {
    const tm = topManager?.stagioni.find((x) => x.anno === manuale.stagione);
    if (!tm) {
      nota(`FantaMister: nessuna classifica Top Manager per il ${manuale.stagione}, premio non assegnato`);
    } else {
      tm.classifica.slice(0, quanti).forEach((r, i) => assegna('FantaMister', i + 1, r.squadra, {
        valore: r.scartoPerVoto, valoreCome: 'punti persi per voto',
      }));
      console.log(`  FantaMister: dalla classifica Top Manager (${tm.fonte}) — ${
        tm.classifica.slice(0, quanti).map((r) => r.squadra).join(', ')}`);
    }
  }

  // --- verifiche ------------------------------------------------------------
  const inArchivio = new Set(s.squadre.map((q) => q.nome));
  for (const v of voci) {
    if (v.squadra && !inArchivio.has(v.squadra)) nota(`${v.premio} ${v.pos}°: '${v.squadra}' non è una squadra del ${manuale.stagione}`);
  }
  // Premi previsti dal tariffario che nessuno ha ancora preso: o perché la coppa
  // è andata all'altra lega, o perché la voce è ancora da compilare.
  const nonDisputate = new Set((manuale.nonDisputate ?? []).map((x) => x.premio));
  const sospesi = [];
  for (const t of cfg.tariffario) {
    if (nonDisputate.has(t.premio)) continue;
    const dati = voci.filter((v) => v.premio === t.premio);
    const mancanti = t.mln.map((_, i) => i + 1).filter((p) => !dati.some((v) => v.pos === p));
    if (mancanti.length) {
      const importo = mancanti.reduce((a, p) => a + t.mln[p - 1], 0);
      sospesi.push({ premio: t.premio, posizioni: mancanti, mln: importo, motivo: t.fonte === 'manuale' ? 'da compilare' : 'non assegnato' });
      nota(`${t.premio}: ${mancanti.map((p) => p + '°').join(', ')} senza squadra (${importo} mln in sospeso)`);
    }
  }

  // --- capitale per squadra -------------------------------------------------
  // Il riporto ha un tetto da regolamento: quello che avanza oltre si perde. Il
  // credito residuo vero resta scritto accanto, così il taglio è visibile.
  const tetto = cfg.limiti?.riportoMax ?? Infinity;
  const squadre = s.squadre.map((q) => {
    const mie = voci.filter((v) => v.squadra === q.nome).sort((a, b) => b.mln - a.mln || a.premio.localeCompare(b.premio, 'it'));
    const premi = mie.reduce((a, v) => a + v.mln, 0);
    const residuo = q.crediti ?? 0;
    const riporto = Math.min(residuo, tetto);
    if (riporto < residuo) nota(`${q.nome}: riporto tagliato a ${tetto} (residuo ${residuo}, ${residuo - riporto} mln persi)`);
    return {
      nome: q.nome,
      presidente: q.allenatore ?? '',
      riporto,
      residuo,
      riportoPerso: residuo - riporto,
      premi,
      // Il 10° posto vale 0: è un piazzamento, non un ricavo, e nella riga
      // della squadra sarebbe solo rumore. Resta nel tabellone dei piazzamenti.
      voci: mie.filter((v) => v.mln > 0).map((v) => ({ premio: v.premio, pos: v.pos, mln: v.mln })),
      totale: cfg.base + riporto + premi,
    };
  // In ordine alfabetico, come i documenti della lega: è una lista da spuntare
  // squadra per squadra, non una classifica di chi è più ricco.
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'it'));

  for (const q of squadre) {
    const taglio = q.riportoPerso ? ` (residuo ${q.residuo}, −${q.riportoPerso})` : '';
    console.log(`  ${q.nome.padEnd(26)} ${cfg.base} + ${String(q.riporto).padStart(3)} + ${String(q.premi).padStart(2)} = ${q.totale}${taglio}`);
  }

  // Il divario fra la più ricca e la più povera ha un tetto da regolamento. Qui
  // si verifica e basta: rientrare nel limite è una decisione della lega (chi
  // cede, chi riceve, quanto), non un calcolo che si possa indovinare.
  const ricca = squadre.reduce((a, b) => (b.totale > a.totale ? b : a));
  const povera = squadre.reduce((a, b) => (b.totale < a.totale ? b : a));
  const divario = {
    valore: ricca.totale - povera.totale,
    limite: cfg.limiti?.divarioMax ?? null,
    ricca: { nome: ricca.nome, totale: ricca.totale },
    povera: { nome: povera.nome, totale: povera.totale },
  };
  divario.rispettato = divario.limite == null || divario.valore <= divario.limite;
  if (!divario.rispettato) {
    nota(`divario ${divario.valore} mln fra ${ricca.nome} (${ricca.totale}) e ${povera.nome} (${povera.totale}): oltre il limite di ${divario.limite}, decide la lega come rientrare`);
  } else if (divario.limite != null) {
    console.log(`  divario ${divario.valore}/${divario.limite} mln — ${ricca.nome} ${ricca.totale}, ${povera.nome} ${povera.totale}`);
  }

  // Premi raggruppati per competizione: è il documento dei piazzamenti.
  const perCompetizione = cfg.tariffario
    .filter((t) => !nonDisputate.has(t.premio))
    .map((t) => ({
      premio: t.premio,
      come: t.come ?? '',
      nota: t.nota ?? '',
      posti: t.mln.map((mln, i) => {
        const v = voci.find((x) => x.premio === t.premio && x.pos === i + 1);
        return {
          pos: i + 1, mln,
          squadra: v?.squadra ?? null,
          altraLega: v?.altraLega ?? null,
          dettaglio: v?.dettaglio ?? '',
          valore: v?.valore ?? null,
          valoreCome: v?.valoreCome ?? '',
          sospeso: !v,
        };
      }),
    }));

  return {
    stagione: manuale.stagione,
    finanzia: manuale.finanzia,
    seasonId: meta.id,
    base: cfg.base,
    limiti: cfg.limiti ?? {},
    divario,
    squadre,
    perCompetizione,
    nonDisputate: manuale.nonDisputate ?? [],
    sospesi,
  };
});

const out = {
  _generato: 'tools/genera-finanze.mjs — non modificare a mano: le correzioni vanno in finanze.json',
  fonte: cfg._fonte,
  metodo: cfg._derivate,
  verifica: cfg._verifica,
  base: cfg.base,
  tariffario: cfg.tariffario,
  stagioni: stagioni.sort((a, b) => b.finanzia.localeCompare(a.finanzia)),
};

const dest = path.join(repo, 'docs', 'finanze.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 1));
console.log(`\n${stagioni.length} stagion${stagioni.length === 1 ? 'e' : 'i'} → ${path.relative(repo, dest)}`);
console.log(avvisi.length ? `${avvisi.length} avviso/i da controllare (sopra).` : 'Nessun avviso: tutti i premi del tariffario sono assegnati.');
