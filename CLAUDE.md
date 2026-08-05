# CLAUDE.md

Archivio storico della lega di fantacalcio **Jolly Premiershit**: sito statico che rende
consultabili i backup FMS di tutte le stagioni.

- **Online**: <https://siranderson.github.io/jolly-premiershit/> · repo `SirAnderson/jolly-premiershit`
- **Stato**: 11 stagioni in archivio (2015/16 → 2025/26), 16 stagioni ricostruite (2009 →
  2025/26), 4.484 tabellini, 1.417 giocatori distinti
- Il README spiega il *cosa* per un lettore umano. Questo file spiega il *perché* e le
  trappole: leggilo prima di toccare parser o dati.

## Comandi

```bash
node tools/build.mjs      # rigenera docs/data/ dalle cartelle-stagione
node tools/serve.mjs      # anteprima su http://localhost:4173 (fetch non funziona su file://)
```

Non esistono dipendenze, test o build step per il sito: solo Node per il builder.
`node --check <file>` è l'unico controllo sintattico disponibile.

## Architettura

```
cartelle js_*_fms / js_*_fcm        i backup, FUORI dal repo (in Downloads o in seasons/)
  └─ tools/fms-parse.mjs            estrae le chiamate `new X(...)` senza eseguire il JS
  └─ tools/continuita.mjs           ricostruisce le franchigie dai presidenti
  └─ tools/build.mjs                orchestra, verifica e scrive
        └─ docs/data/<anno>.json    una stagione per file (~150 kB)
        └─ docs/data/tabellini/     un file per giornata (~35 kB), caricato su richiesta
        └─ docs/data/index.json     indice, palmarès, all-time, continuità
              └─ docs/app.js        SPA vanilla, routing su hash, nessuna dipendenza
```

`docs/data/` è **generato**: non modificarlo a mano, si rigenera. I backup sono la fonte e
**non vanno mai riscritti**: ogni correzione passa da `correzioni.json`, così il dato resta
distinguibile dalla correzione.

Caso a parte: la pagina **Rose 2026/27** (migrazione della lega a Fantacalcio.it) legge
`docs/rose-fantagazz.json`, generato da `ruoli/genera-rose-fantagazz.py` (Python + openpyxl)
dai file di `ruoli/`, non dai backup. Sta in `docs/` e **non** in `docs/data/` perché il
build svuota `docs/data/` a ogni run e lo cancellerebbe. L'abbinamento dei nomi fra le due
piattaforme e le sue trappole (omonimi, iniziali, cognomi composti) sono documentati in
testa allo script.

## Il principio che regge tutto: verificare, non assumere

Ogni informazione dedotta dai backup è confrontata con una fonte indipendente, e quando la
verifica non passa **il sito lo dichiara invece di indovinare**. È la regola più importante
del progetto: mantienila.

- Le classifiche del file sono confrontate col **ricalcolo dagli incontri**; ogni differenza
  è un avviso di build.
- Il totale di ogni tabellino è confrontato col fantapunteggio del calendario: **4.484 su
  4.484 coincidono**.
- Quali undici hanno contato in una partita non è nei dati: si ricostruisce con due regole
  accettate solo se la somma torna col parziale dichiarato (99,5% dei casi). Nei 21 tabellini
  senza voti e nell'unico caso inspiegato la pagina scrive che non lo sa.
- Un'unione di franchigie viene **scartata** se i due nomi compaiono nella stessa stagione:
  due squadre in campo insieme non possono essere la stessa.

## Trappole nei backup (tutte già pagate)

Due generazioni di export: **`fms`** (recenti) e **`fcm`** (fino al 2016/17). Cambiano i nomi
dei file, non i costruttori. Gli export `fcm` includono i file `*Funzioni.js` che
**dichiarano le firme**: quando serve una mappatura di campi, si legge là, non si conta a
occhio. Il parser risolve i prefissi con `pick(files, 'ClassificaDati.js')`.

- **`MI` è la media inglese** (`punti − 2 × partite`), non una penalizzazione. La
  penalizzazione è `bm`, l'ultimo campo di `C()`, intestato "B/M".
- **Virgola decimale** nelle statistiche giocatori degli export `fcm` (`5,848`): senza
  normalizzarla le medie diventano tutte vuote.
- **La query "Tutti i dati"** è `QueryQ1` nei backup nuovi e `QueryQ43` nei vecchi (dove
  `Q1` è la classifica cannonieri): si individua dal nome in `QueryDati.js`.
- Nelle rose il campo che sembra il numero di maglia sono i **crediti pagati** (verificato
  contro `arrBilanci`: 371 movimenti su 373).
- Gli **id squadra sono locali alla lega**: nelle competizioni inter-lega collidono, quindi
  il ricalcolo delle classifiche è indicizzato per nome.
- Le **competizioni inter-lega** (Champions/Europa League 2015/16 contro un'altra lega) sono
  escluse: le avversarie stanno in backup separati. Rilevate dal marcatore `{ZIBELLIGA}`.
- Nelle **coppe a eliminazione diretta** i gol dei rigori si sommano al risultato: la finale
  2022/23 è 9-8 con 74 contro 72,5 fantapunti.
- `stagione` in `fmsLegaDati.js` non è affidabile (2020/21 e 2021/22 dichiarano entrambi 12):
  ordinare e identificare **per annata**.
- Nei tabellini il cognome è in **maiuscolo** e precede il nome: è ciò che rende sicura
  l'abbreviazione "Nicolussi Caviglia H.".

### L'albo d'oro interno (solo negli export `fcm`)

Contiene i piazzamenti dal 2007 al 2014, cioè stagioni senza backup, e per il 2009-2014 le
classifiche **complete con i presidenti**: è la base della ricostruzione. Ma:

- `AdOF` conserva **un solo nome per squadra**, non uno per stagione. I nomi del 2009-2014
  sono quindi incompleti *per costruzione*: nella UI vanno in grigio, e i cambi di nome al
  confine col primo backup sono datati "2015/16 **o prima**".
- L'identità della squadra nell'era pre-archivio è l'**id di `AdOF`**, non il nome.
- Manca il **2006**; del **2011** c'è solo la Coppa Jolly; il **2012** era registrato senza
  l'ultima giornata e col vincitore sbagliato.

## Lo strato di conoscenza manuale

Due file, entrambi con il motivo scritto accanto a ogni voce. Il build stampa tutto ciò che
applica: le correzioni non devono mai diventare magia invisibile.

**`correzioni.json`** — ciò che i backup non sanno, dichiarato da chi c'era:

| Sezione | A cosa serve | Oggi contiene |
|---|---|---|
| `presidenti` | soprannomi della stessa persona | Sir=Delle, Peter=Pietro, Cina=Livro, Puch=Manuel, Ricky=R, Teppenny=Alle |
| `presidentiSquadra` | presidenti mancanti in tutte le stagioni di una squadra | Baroque Works = Teppenny e Oddi |
| `nomiSquadra` | nome di una squadra in una stagione pre-archivio | 2012: Grande Fratello → Gli Adoni |
| `alboScarta` | righe d'albo smentite | 2005 (troppo vecchio), i doppi campionati 2007 e 2008 |
| `alboPosizioni` | posizioni sbagliate | 2012: Animal Friends primo |

Gli alias dei presidenti **non sono cosmetici**: senza Sir=Delle, Real Colizzati → Hellfire
F.C. sembra un passaggio di mano invece di un cambio di nome. E i soprannomi di **una sola
lettera** contano: la "R" di Top Team è una persona (un filtro `length > 1` creava due
passaggi di mano inesistenti).

**`coppe-europee.json`** — vittorie nelle coppe inter-lega contro la Zibelliga (Champions,
Europa League, Supercoppa Europea, Intercontinentale), assenti dai backup: fonte è il docx
in radice al repo. Contano solo le vittorie Premiershit; le voci coi nomi dei presidenti
sono squadre Zibelliga delle stesse persone (il Delle di Winning Eleven **è un altro
Delle**, non Sir). La CL 2013/14 è già nell'albo interno come "Seven Heaven 2013": il file
la marca `giaNellAlboInterno` e il build la salta dichiarandolo.

**`franchigie.json`** — override dell'identità delle squadre. **Oggi vuoto**, perché le
unioni si derivano dalla ricostruzione; conserva le `_decisioni` prese sui casi ambigui. Le
unioni forzate a mano si riconoscono nell'output del build: `⚑` invece di `·`.

## La ricostruzione delle franchigie

`tools/continuita.mjs` collega le squadre di stagioni consecutive con quattro regole in
ordine: **stesso id nell'albo** → **stesso nome** → **presidenti in comune** (abbinamenti più
forti per primi) → **passaggio di mano** (una sola uscita e un solo ingresso nella stagione:
in una lega a numero chiuso è l'unico abbinamento possibile, non una congettura). Con più di
un posto cambiato non si indovina.

Risultato: **10 franchigie, tutte dal 2009**, 18 cambi di nome, 9 passaggi di mano, 40
presidenti. Questa ricostruzione **decide l'identità delle squadre in tutto il sito**:
palmarès, albo d'oro e all-time seguono lo slot, quindi chi prende una squadra ne eredita
storia e trofei (decisione della lega, non default tecnico).

## Convenzioni della UI

Registro *product*: la UI serve i dati. Dettagli in `DESIGN.md`.

- **Punti o fantapunti, sempre distinti.** I fantapunti comprendono il modificatore e
  generano i gol; i punti no. Mai un'etichetta ambigua: le colonne omonime stanno sotto
  intestazioni di gruppo ("Fantapunti · col modificatore" / "Punti · senza modificatore").
  FantaCulo e FantaSfiga si leggono sulla **media punti**.
- **Niente pannelli di spiegazione.** Come un dato è calcolato sta nel README, non
  nell'interfaccia. Quello che serve per leggere una tabella vive nei `title`, nelle
  etichette di gruppo e nei sottotitoli. I caveat di una singola riga stanno dentro quella
  riga (es. "undici non ricostruiti" nell'intestazione della squadra).
- Tabelle: intestazione e prime colonne sticky, scroll orizzontale **dentro** `.tablewrap`
  (il body non scorre mai in orizzontale), colonne secondarie con `.hide-sm`.
- Ordinamento **per tabella** (`data-table` + `data-sort`), non per vista.
- Stato nell'hash: ogni vista è un link condivisibile. Dopo il re-render `route()` ripristina
  focus e cursore del campo di ricerca.
- Tema chiaro/scuro scritto su `<html data-theme>` da uno script inline prima del primo
  paint. Contrasti verificati sul rendering: nessuna coppia sotto 4,5:1.
- Bersagli da toccare ≥44px. Attenzione: `display: grid` su un contenitore con più nodi di
  testo li impila (ha fatto andare a capo il risultato `2–0`); usare `flex`.

## Git e pubblicazione

- **Mai la mail `@logifuture.com`** nei commit: l'identità del repo è
  `SirAnderson <7189387+SirAnderson@users.noreply.github.com>` (già in `.git/config`).
- **Nessun trailer `Co-Authored-By`** nei messaggi di commit: richiesta esplicita, la storia
  è stata riscritta per rimuoverlo.
- Messaggi in italiano, corpo che spiega *perché*, non solo *cosa*.
- Pages pubblica da `main` / `/docs`, senza Action: i JSON sono generati e committati. Per
  aggiornare: `node tools/build.mjs`, commit di `docs/data/`, push.

## Aggiungere una stagione

Copia la cartella di backup in `seasons/` o lasciala in `Downloads`: il builder cerca in
entrambi (`seasons/` è in `.gitignore`, i backup non entrano nel repo). Poi
`node tools/build.mjs` e **leggi gli avvisi**: due cartelle con la stessa annata vengono
ignorate con un messaggio, e ogni disallineamento fra file e ricalcolo viene stampato.

## Possibili prossimi passi

- **Classifiche giocatori**: i backup vecchi avevano 43 query salvate (cannonieri, fairplay,
  difese più forti, i più costanti, pararigori…). Nei nuovi resta solo "Tutti i dati", che però
  contiene le colonne sorgente di tutte: sono ricalcolabili per tutte le stagioni.
- **Scheda giocatore**: dai tabellini si ricava quante volte è stato *schierato* e con che
  rendimento, dato diverso dalla sua media in Serie A.
- Dati mancanti che chiuderebbero dei buchi: un backup del 2010/11, e i dati della lega
  avversaria per le competizioni inter-lega del 2015/16.
