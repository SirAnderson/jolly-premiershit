# Jolly Premiershit · archivio storico

Sito statico che raccoglie **classifiche, calendari e rose** di tutte le stagioni della lega,
generato dai backup FMS (FantaMaster Suite / skin ReVo).

Nessuna dipendenza: serve solo Node per rigenerare i dati. Il sito è HTML, CSS e JS a mano.

```
tools/fms-parse.mjs   parser dei backup (nessuna dipendenza, non esegue il JS dei file)
tools/build.mjs       genera docs/data/*.json dalle cartelle-stagione
tools/serve.mjs       server statico per l'anteprima locale
docs/                 il sito pubblicato da GitHub Pages
docs/data/            JSON generati (index.json + una stagione per file)
tools/continuita.mjs  ricostruisce le franchigie dai presidenti, stagione per stagione
franchigie.json       override manuali dell'identita delle squadre (di norma vuoto)
correzioni.json       cio' che i backup non sanno: soprannomi della stessa persona,
                      nomi di squadra pre-archivio, righe dell'albo da scartare
                      o da correggere
```

## Aggiungere una stagione

1. Copia la cartella di backup (quella che contiene `fmsLegaDati.js`) in `seasons/`,
   oppure lasciala dove sta: il builder cerca anche nelle cartelle sorelle del repo.
2. Rigenera i dati:

```bash
node tools/build.mjs
```

Il builder trova da sé le cartelle-stagione, non serve elencarle. Se stanno altrove:

```bash
node tools/build.mjs "C:/percorso/js_2016-17_8_fms"
```

3. Controlla l'output: per ogni stagione stampa squadre, giornate, incontri, tesserati e
   **se la classifica del file coincide col ricalcolo dagli incontri**. Gli avvisi vanno letti.
4. Committa `docs/data/` e fai push: Pages ripubblica da sé.

## Anteprima locale

```bash
node tools/serve.mjs
```

Poi apri <http://localhost:4173>. Serve un server HTTP vero: con `file://` il browser
blocca `fetch()` e il sito resta vuoto.

## Pubblicazione su GitHub Pages

Nelle impostazioni del repository: **Settings → Pages → Source: Deploy from a branch**,
poi **Branch: `main`, cartella `/docs`**. Nessuna GitHub Action necessaria, perché i JSON
sono già generati e committati. Il file `docs/.nojekyll` evita che Jekyll filtri i file.

## Come vengono letti i backup

I file di backup sono sorgenti JavaScript con costruttori a posizione fissa
(`a[1]=new C(7,2,3,1,"Piazza Affari",...)`) e stringhe deduplicate in variabili-etichetta
(`xg153`, `xa21`, `xc60`). Il parser non esegue quel codice: estrae le chiamate con un
tokenizer che rispetta stringhe e parentesi, poi risolve le etichette.

Esistono due generazioni di export: **`fms`** (recenti) e **`fcm`** (fino al 2016/17).
Cambiano i nomi dei file, non i costruttori. Gli export `fcm` includono anche i file
`*Funzioni.js`, che **dichiarano le firme** dei costruttori: la mappatura dei campi non è
dedotta, è quella scritta là dentro. Per esempio:

```
C(ID, IDGirone, IDCompetizione, Pos, Nome, Presidente, Punti, PCV, PCN, PCP, PFV, PFN, PFP,
  RCF, RCS, RFF, RFS, MI, PMed, PMin, PMax, PDevSt, PAvv, PTot,
  TMed, TMin, TMax, TDevSt, TAvv, TTot, bm)
```

Scelte che vale la pena conoscere:

- **Punti o fantapunti.** Ogni blocco di medie e totali esiste in due versioni: `P…`
  (parziale, punteggio **normale**, senza modificatore) e `T…` (totale, **fanta**, col
  modificatore). Il sito le tiene sempre distinte e sono i fantapunti a generare i gol.
- **MI è la media inglese** (`punti − 2 × partite`), non una penalizzazione: verificato su
  tutte le squadre del 2016/17. La penalizzazione o bonus in punti è `bm`, l'ultimo campo,
  che la classifica FMS intesta "B/M".
- **Virgola decimale.** Negli export `fcm` le statistiche dei giocatori usano la virgola
  (`5,848`) dentro stringhe separate da `%`: va normalizzata, altrimenti tutte le medie
  diventano vuote.
- **Quale query leggere.** Le statistiche per giocatore stanno nella query "Tutti i dati",
  che è `QueryQ1` negli export recenti e `QueryQ43` in quelli vecchi (dove `Q1` è la
  classifica cannonieri). Il parser la individua dal nome dichiarato in `QueryDati.js`, con
  ripiego sulla query con l'intestazione più ricca.
- **Competizioni inter-lega escluse.** Champions League, Europa League, Supercoppa Europea
  e Coppa Intercontinentale del 2015/16 si giocavano contro un'altra lega, i cui dati
  stanno in backup separati: vengono escluse. Il riconoscimento è automatico (compaiono
  squadre marcate con la lega d'origine, es. `Splinter Team {ZIBELLIGA}`).

- **Classifiche.** Fa fede `fmsClassificaDati.js`, perché include penalizzazioni e
  l'ordine ufficiale dei criteri di parità. In parallelo la classifica viene **ricalcolata
  dagli incontri** e le due versioni confrontate: ogni differenza diventa un avviso a
  video durante il build. Se il file manca o ha un formato non riconosciuto, si usa il
  ricalcolo (segnalato nella pagina).
- **Fantapunti.** I backup recenti riportano due colonne, con e senza modificatore difesa.
  Il builder non assume quale sia quella ufficiale: sceglie la colonna che spiega meglio i
  gol realmente segnati, stagione per stagione.
- **Costo dei giocatori.** Nelle rose il campo che sembra il numero di maglia sono in
  realtà i **crediti pagati**: verificato confrontandolo col registro dei bilanci
  (371 movimenti su 373 coincidono; le 2 eccezioni sono riacquisti a zero).
- **Statistiche dei giocatori.** Valgono per l'intera stagione di Serie A, non solo per le
  giornate in cui il giocatore è stato schierato: quel dato, più preciso, sta nei tabellini.
- **Eliminazione diretta.** Nelle finali e semifinali di coppa il punteggio comprende i
  calci di rigore, quindi può non rispecchiare i fantapunti (es. una finale 9-8 con 74
  contro 72,5): il tabellino della partita lo mostra riga per riga.
- **Squadre che cambiano nome.** Le pagine di stagione mostrano sempre il nome dell'epoca.
  Per palmarès, albo d'oro e all-time l'identità della squadra viene dalla ricostruzione dai
  presidenti (vedi sotto), non da una mappa scritta a mano. `franchigie.json` serve solo
  come override per i casi che i dati non possono risolvere, e di norma è vuoto. Il builder
  **valida** ogni unione: se due nomi uniti compaiono nella stessa stagione l'unione viene
  scartata con un avviso, perché due squadre in campo insieme non possono essere la stessa.
- **Tabellini.** Un file per giornata sotto `docs/data/tabellini/` (~35 kB), scaricato
  solo quando si apre una partita. Per ogni squadra: formazione con voti, bonus e
  fantavoti, modificatore scomposto per reparto, fattore campo, parziale, totale e gol.
  Il totale di ogni tabellino è confrontato col fantapunteggio del calendario:
  **4.076 su 4.076 coincidono**. Quali undici abbiano contato non è scritto nei dati e
  viene ricostruito con due regole, accettate solo se la somma dei fantavoti coincide col
  parziale dichiarato: il blocco iniziale fino al primo ruolo negativo (93,7% dei casi,
  di norma 11 giocatori, in 40 casi 12) oppure i primi undici con fantavoto (5,7%). Nei
  21 tabellini privi di voti e nell'unico caso non spiegato la pagina lo dice invece di
  indovinare.
- **Rigori.** Nelle fasi a eliminazione diretta i gol dei rigori si sommano al risultato:
  la finale di Coppa 2022/23, Arro-Gandhi 9-8, sono 2 gol da 74 fantapunti più 7 rigori
  contro 2 gol da 72,5 più 6. Il tabellino mostra i rigoristi e i loro voti.
- **Era pre-archivio.** Gli export `fcm` contengono un albo d'oro interno con i
  piazzamenti dal 2005 al 2014, cioè stagioni di cui non esiste un backup completo. Per il
  2009-2014 riporta le classifiche complete **con i presidenti**, e questo permette di
  ricondurre ogni titolo dell'epoca alla squadra di oggi: nessun vincitore resta orfano.
  Nel palmarès gli anni pre-archivio sono numeri secchi (`2013`) contro le annate
  dell'archivio (`2013/14`).
  Attenzione: nell'albo interno il campo `stagione` è il contatore delle stagioni della
  lega (2009 = 1 … 2014 = 6), **non** un secondo campionato nello stesso anno, quindi non
  va mostrato come tale.
- **Numero di stagione.** Nei backup 2020/21 e 2021/22 il campo `stagione` vale 12 in
  entrambi (errore nell'export originale). Ordinamenti e identificatori usano l'annata,
  che è univoca.

## Sorgenti nel repository

`seasons/` è in `.gitignore`: per impostazione predefinita i backup non finiscono nel
repository, che resta leggero. Se preferisci conservarli assieme al sito, togli quella
riga dal `.gitignore`.

## Ricostruzione delle franchigie

`tools/continuita.mjs` ricostruisce la storia delle squadre dai **presidenti**, stagione
per stagione, senza euristiche sui nomi. Fonti: le classifiche di campionato dei backup
(2015/16 →) e l'albo d'oro interno agli export vecchi, che per il 2009-2014 riporta la
classifica completa con i presidenti — manca solo il 2011.

Quattro regole, applicate in quest'ordine:

0. **Stesso id nell'albo.** Nell'era pre-archivio l'identità della squadra è l'id di `AdOF`,
   non il nome: così un cambio totale di gestione non spezza la catena e resta comunque
   registrato come passaggio di mano.
1. **Stesso nome** nella stagione precedente. Ha la precedenza sui presidenti: senza questa,
   una squadra che cambia nome può rubare la continuità a quella che il nome l'ha tenuto.
2. **Presidenti in comune**: la squadra ha cambiato nome ma è la stessa gente. Gli
   abbinamenti più forti (più presidenti condivisi) vengono assegnati per primi.
3. **Passaggio di mano**: se in una stagione esattamente una squadra sparisce e una compare,
   in una lega a numero chiuso la nuova ha preso il posto della vecchia. È l'unico
   abbinamento possibile, non una congettura. Con più di un posto cambiato nella stessa
   stagione non si indovina: restano un'uscita e un ingresso separati.

Una squadra risulta **passata di mano** quando la continuità è certa (stesso id, o unico
posto cambiato nella stagione) ma nessun presidente resta: sono 10 casi in quindici anni.

Perché funzioni servono i **soprannomi**: la stessa persona compare come Delle o Sir, Livro
o Cina, Manuel o Puch, Peter o Pietro. Le equivalenze stanno in `correzioni.json`, e senza
di esse Real Colizzati → Hellfire F.C. sembrerebbe un passaggio di mano invece di un cambio
di nome. Anche i soprannomi di una sola lettera contano: la "R" di Top Team è una persona.

**Quello che l'albo non sa.** `AdOF` conserva **un solo nome per squadra** — dieci righe,
una per squadra — e i piazzamenti puntano solo all'id. Quindi per il 2009-2014 i presidenti
sono per stagione ma i **nomi no**: il nome mostrato è quello registrato nell'albo, ripetuto,
e i cambi di nome di quegli anni non esistono nei dati. Di conseguenza gli 8 cambi di nome
che cadono al confine col primo backup sono datati **"2015/16 o prima"**, non 2015/16: si sa
che entro quella stagione il nome era cambiato, non quando. I 9 cambi successivi, che stanno
fra due backup, sono datati con certezza. Sul sito i nomi dall'albo sono in grigio con la
spiegazione nel titolo.

Altri limiti dell'albo, emersi confrontandolo con chi c'era: **manca il 2006**, del **2011**
c'è solo la Coppa Jolly (non la classifica), il **2007 e il 2008** avevano due campionati a
testa (mai giocati: le righe in eccesso sono scartate in `correzioni.json`), e il campionato
**2012** era registrato senza l'ultima giornata, con Shanga Ghebber e Animal Friends a 60
punti pari e il titolo assegnato alla squadra sbagliata. Le posizioni corrette stanno in
`alboPosizioni`: la riga si corregge, e tutta la classifica di quella stagione viene marcata
come incompleta, perché se il primo posto era sbagliato non c'è motivo di fidarsi del resto.

La ricostruzione è mostrata nella pagina Franchigie e **decide l'identità delle squadre in
tutto il sito**: palmarès, albo d'oro e classifica all-time seguono lo slot, quindi chi
prende una squadra ne eredita storia e trofei. Le decisioni prese dalla lega sui casi
ambigui sono registrate in `franchigie.json` sotto `_decisioni`, e le unioni forzate a mano
si riconoscono nell'output del build: `⚑` invece di `·`.
