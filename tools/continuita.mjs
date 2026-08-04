/**
 * Ricostruzione delle franchigie dai presidenti, stagione per stagione.
 *
 * Fonti: le classifiche di campionato dei backup (2015/16 →) e l'albo d'oro
 * interno agli export vecchi, che per il 2009-2014 riporta la classifica intera
 * con i presidenti. Il 2011 e gli anni prima del 2009 sono incompleti.
 *
 * L'idea: due squadre di stagioni consecutive sono la stessa franchigia se
 * condividono almeno un presidente, anche quando cambiano nome. Quando invece
 * un nome sparisce e ne compare un altro senza presidenti in comune, la squadra
 * è passata di mano. Nessuna euristica sui nomi: contano solo le persone.
 */

/**
 * "Gabri, Jurgen e Alle" → ["gabri", "jurgen", "alle"]
 * `alias` unisce i soprannomi della stessa persona (Delle e Sir, Livro e Cina…):
 * senza questa normalizzazione un presidente che cambia soprannome sembra una
 * persona nuova, e la continuità della squadra si spezza.
 */
export function presidenti(raw, alias = new Map()) {
  return String(raw ?? '')
    .replace(/(^|\s)E(\s|$)/g, ' ') // "Jurgen, Alle E Oddi": congiunzione, non un nome
    .split(/[,;/&]| e | ed |\s+/i)
    .map((x) => x.trim().toLowerCase())
    // I soprannomi di una lettera sono validi: "R" di Top Team è una persona.
    .filter((x) => x.length > 0)
    .map((x) => alias.get(x) ?? x);
}

/**
 * Applica le correzioni manuali alle righe dell'albo d'oro: scarta quelle
 * smentite da chi c'era e forza le posizioni sbagliate, scambiandole con chi
 * occupava quel posto. La classifica corretta viene marcata come incompleta:
 * se il primo posto era sbagliato perché mancava una giornata, non c'è motivo
 * di fidarsi del resto dell'ordine.
 */
export function correggiAlbo(righe, correzioni = {}) {
  const scarta = new Set((correzioni.alboScarta ?? []).map((x) => `${x.anno}|${x.stagione}`));
  const out = righe
    .filter((r) => !scarta.has(`${r.anno}|${r.stagione}`))
    .map((r) => ({ ...r }));

  for (const f of correzioni.alboPosizioni ?? []) {
    const gruppo = out.filter((r) => r.anno === f.anno && r.stagione === f.stagione
      && (!f.competizione || r.competizione === f.competizione));
    const target = gruppo.find((r) => r.squadra === f.squadra);
    if (!target) continue;
    const occupante = gruppo.find((r) => r.posizione === f.posizione && r !== target);
    const precedente = target.posizione;
    target.posizione = f.posizione;
    target.posizioneCorretta = true;
    if (occupante) { occupante.posizione = precedente; occupante.posizioneCorretta = true; }
    for (const r of gruppo) r.classificaIncompleta = true;
  }
  return out;
}

/** Mappa alias → canonico (tutto minuscolo) dalle correzioni manuali. */
export function mappaAlias(correzioni) {
  const m = new Map();
  for (const p of correzioni?.presidenti ?? []) {
    for (const a of p.alias ?? []) m.set(String(a).toLowerCase(), String(p.canonico).toLowerCase());
  }
  return m;
}

/**
 * Costruisce l'elenco delle stagioni con le squadre e i loro presidenti.
 * `stagioniArchivio`: [{ id, anno, righe: [{ nome, allenatore }] }]
 * `alboStorico`: righe AdOP di tutte le stagioni (anche fuori archivio).
 */
export function stagioniConSquadre(stagioniArchivio, alboStorico, correzioni = {}) {
  const alias = mappaAlias(correzioni);
  // Correzioni ai nomi pre-archivio: chiave anno|nome dell'albo.
  const nomiCorretti = new Map(
    (correzioni.nomiSquadra ?? []).map((c) => [`${c.anno}|${c.albo}`, c]),
  );
  const out = [];

  // Era pre-archivio: si usa la classifica di campionato dell'albo, quando c'è
  // per intero (una riga per squadra). Gli anni con un solo vincitore non
  // permettono di ricostruire chi c'era e vengono ignorati qui.
  const perAnno = new Map();
  for (const r of alboStorico) {
    if (!/campionato/i.test(r.competizione)) continue;
    const k = `${r.anno}|${r.stagione}`;
    if (!perAnno.has(k)) perAnno.set(k, []);
    perAnno.get(k).push(r);
  }
  for (const [k, righe] of perAnno) {
    if (righe.length < 4) continue; // troppo poche: non è una classifica
    const [anno, stagione] = k.split('|').map(Number);
    out.push({
      chiave: `${anno}`,
      etichetta: String(anno),
      anno,
      stagione,
      fonte: 'albo',
      squadre: righe
        .sort((a, b) => a.posizione - b.posizione)
        .map((r) => {
          const corr = nomiCorretti.get(`${anno}|${r.squadra}`);
          return {
            nome: corr?.nome ?? r.squadra,
            nomeAlbo: corr ? r.squadra : null,
            corretto: !!corr,
            idAlbo: r.idSquadra ?? null,
            allenatore: r.allenatore,
            presidenti: presidenti(r.allenatore, alias),
          };
        }),
    });
  }

  for (const s of stagioniArchivio) {
    out.push({
      chiave: s.id,
      etichetta: s.anno ?? s.id,
      anno: Number(String(s.anno ?? '').slice(0, 4)) || 0,
      stagione: s.stagione ?? null,
      fonte: 'backup',
      squadre: s.righe.map((r) => ({ nome: r.nome, allenatore: r.allenatore, presidenti: presidenti(r.allenatore, alias) })),
    });
  }

  // Una stagione per annata: il backup vince sull'albo (dati completi)
  const perAnnata = new Map();
  for (const s of out.sort((a, b) => a.anno - b.anno)) {
    const p = perAnnata.get(s.anno);
    if (!p || (p.fonte === 'albo' && s.fonte === 'backup')) perAnnata.set(s.anno, s);
  }
  return [...perAnnata.values()].sort((a, b) => a.anno - b.anno);
}

/**
 * Collega le squadre di stagioni consecutive e ricostruisce le catene.
 * Restituisce { catene, passaggi, buchi }.
 */
export function ricostruisci(stagioni) {
  const catene = []; // { id, tappe: [{ stagione, nome, allenatore, presidenti }] }
  const passaggi = []; // squadre passate di mano
  const buchi = []; // salti fra annate non consecutive

  let precedente = null;
  for (const st of stagioni) {
    if (precedente && st.anno - precedente.anno > 1) {
      buchi.push({ da: precedente.etichetta, a: st.etichetta, anniMancanti: st.anno - precedente.anno - 1 });
    }

    const attive = catene.filter((c) => c.tappe[c.tappe.length - 1].annata === precedente?.anno);
    const usate = new Set();
    const assegnate = new Map(); // squadra -> { catena, motivo }
    const ultimaDi = (c) => c.tappe[c.tappe.length - 1];

    // Passata 0: stesso id nell'albo. Nell'era pre-archivio l'identità della
    // squadra è l'id, non il nome: così un cambio totale di gestione non spezza
    // la catena, e resta comunque registrato come passaggio di mano.
    for (const sq of st.squadre) {
      if (sq.idAlbo == null) continue;
      const c = attive.find((x) => !usate.has(x) && ultimaDi(x).idAlbo === sq.idAlbo);
      if (c) { usate.add(c); assegnate.set(sq, { catena: c, motivo: 'stesso id nell’albo' }); }
    }

    // Passata 1: stesso nome. Ha la precedenza sui presidenti, altrimenti una
    // squadra che cambia nome può rubare la catena a quella che il nome l'ha tenuto.
    for (const sq of st.squadre) {
      if (assegnate.has(sq)) continue;
      const c = attive.find((x) => !usate.has(x) && ultimaDi(x).nome === sq.nome);
      if (c) { usate.add(c); assegnate.set(sq, { catena: c, motivo: 'stesso nome' }); }
    }

    // Passata 2: presidenti in comune, gli abbinamenti più forti per primi.
    const coppie = [];
    for (const sq of st.squadre) {
      if (assegnate.has(sq)) continue;
      for (const c of attive) {
        if (usate.has(c)) continue;
        const comuni = sq.presidenti.filter((n) => ultimaDi(c).presidenti.includes(n));
        if (comuni.length) coppie.push({ sq, c, comuni });
      }
    }
    coppie.sort((a, b) => b.comuni.length - a.comuni.length);
    for (const { sq, c, comuni } of coppie) {
      if (assegnate.has(sq) || usate.has(c)) continue;
      usate.add(c);
      assegnate.set(sq, { catena: c, motivo: `presidenti in comune: ${comuni.join(', ')}` });
    }

    // Passata 3: passaggio di mano. Se esattamente una squadra esce e una entra,
    // in una lega a numero chiuso la nuova ha preso il posto della vecchia:
    // l'abbinamento è l'unico possibile, non una congettura.
    const nuove = st.squadre.filter((sq) => !assegnate.has(sq));
    const orfane = attive.filter((c) => !usate.has(c));
    if (nuove.length === 1 && orfane.length === 1) {
      usate.add(orfane[0]);
      assegnate.set(nuove[0], { catena: orfane[0], motivo: 'passaggio di mano', passaggio: true });
    }

    for (const sq of st.squadre) {
      const a = assegnate.get(sq);
      // `fonte` conta: per l'era pre-archivio il nome viene dall'albo, che ne
      // conserva uno solo per squadra. Quei nomi non sono per stagione.
      const tappa = {
        annata: st.anno, etichetta: st.etichetta, nome: sq.nome, allenatore: sq.allenatore,
        presidenti: sq.presidenti,
        fonte: sq.corretto ? 'correzione' : st.fonte,
        nomeAlbo: sq.nomeAlbo ?? null,
        idAlbo: sq.idAlbo ?? null,
      };
      if (a) {
        const ultima = ultimaDi(a.catena);
        // Continuità certa (stesso id) ma nessun presidente in comune: la squadra
        // è passata a gente nuova. È un passaggio di mano quanto gli altri.
        if (!a.passaggio && ultima.presidenti.length && !sq.presidenti.some((p) => ultima.presidenti.includes(p))) {
          a.passaggio = true;
          a.motivo = 'stesso posto in classifica ma nessun presidente in comune';
        }
        if (a.passaggio) {
          // Chi arriva può essere già stato in questo stesso posto in passato:
          // non è un volto nuovo, è un ritorno.
          const passati = new Set(a.catena.tappe.flatMap((t) => t.presidenti));
          const ritorni = sq.presidenti.filter((p) => passati.has(p));
          passaggi.push({
            annata: st.etichetta, tipo: 'passaggio',
            da: ultima.nome, daPresidenti: ultima.allenatore,
            a: sq.nome, aPresidenti: sq.allenatore,
            motivo: a.motivo ?? 'nessun presidente in comune: unica uscita e unico ingresso della stagione',
            ritorni,
          });
          tappa.passaggio = true;
          if (ritorni.length) tappa.ritorni = ritorni;
        } else if (ultima.nome !== sq.nome) {
          // Se il nome precedente viene dall'albo, sappiamo che il cambio è
          // avvenuto *entro* questa stagione, non che sia avvenuto qui: l'albo
          // registra un solo nome per tutta l'era pre-archivio.
          passaggi.push({
            annata: st.etichetta, tipo: 'rinomina',
            da: ultima.nome, daPresidenti: ultima.allenatore,
            a: sq.nome, aPresidenti: sq.allenatore,
            motivo: a.motivo,
            dataIncerta: ultima.fonte !== 'backup',
          });
        }
        a.catena.tappe.push(tappa);
      } else {
        catene.push({ id: catene.length + 1, tappe: [tappa] });
        if (precedente) {
          passaggi.push({
            annata: st.etichetta, tipo: 'nuova', a: sq.nome, aPresidenti: sq.allenatore,
            motivo: 'nessun presidente in comune, e più di un posto cambiato nella stessa stagione',
          });
        }
      }
    }

    for (const c of attive) {
      if (usate.has(c)) continue;
      const ultima = ultimaDi(c);
      passaggi.push({
        annata: st.etichetta, tipo: 'uscita',
        da: ultima.nome, daPresidenti: ultima.allenatore,
        motivo: 'non compare più nella stagione successiva',
      });
    }

    precedente = st;
  }

  // nome attuale = ultima tappa; nomi storici = tutti gli altri
  for (const c of catene) {
    const ultima = c.tappe[c.tappe.length - 1];
    c.nome = ultima.nome;
    c.attiva = ultima.annata === stagioni[stagioni.length - 1].anno;
    c.exNomi = [...new Set(c.tappe.map((t) => t.nome))].filter((x) => x !== c.nome);
    c.dal = c.tappe[0].etichetta;
    c.al = ultima.etichetta;
    c.stagioni = c.tappe.length;
    c.presidentiStorici = [...new Set(c.tappe.flatMap((t) => t.presidenti))];
  }
  catene.sort((a, b) => Number(b.attiva) - Number(a.attiva) || b.stagioni - a.stagioni || a.nome.localeCompare(b.nome, 'it'));
  return { catene, passaggi, buchi };
}

/** Per ogni presidente: in quali squadre e stagioni è comparso. */
export function presidentiStorico(stagioni, correzioni = {}) {
  // soprannomi alternativi, per mostrare "già Delle" accanto al nome canonico
  const altri = new Map();
  for (const p of correzioni.presidenti ?? []) {
    altri.set(String(p.canonico).toLowerCase(), (p.alias ?? []).map(String));
  }
  const per = new Map();
  for (const st of stagioni) {
    for (const sq of st.squadre) {
      for (const p of sq.presidenti) {
        const t = per.get(p) ?? { nome: p, tappe: [] };
        t.tappe.push({ annata: st.etichetta, anno: st.anno, squadra: sq.nome });
        per.set(p, t);
      }
    }
  }
  const ultimaAnnata = stagioni[stagioni.length - 1].anno;
  return [...per.values()].map((t) => ({
    ...t,
    alias: altri.get(t.nome) ?? [],
    stagioni: t.tappe.length,
    dal: t.tappe[0].annata,
    al: t.tappe[t.tappe.length - 1].annata,
    attivo: t.tappe[t.tappe.length - 1].anno === ultimaAnnata,
    squadre: [...new Set(t.tappe.map((x) => x.squadra))],
  })).sort((a, b) => Number(b.attivo) - Number(a.attivo) || b.stagioni - a.stagioni || a.nome.localeCompare(b.nome, 'it'));
}
