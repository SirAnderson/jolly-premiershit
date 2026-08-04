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
franchigie.json       quali nomi diversi sono la stessa squadra (solo albo e all-time)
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

Scelte che vale la pena conoscere:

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
- **Statistiche dei giocatori.** Vengono da `fmsQueryQ1.js` e valgono per l'intera
  stagione di Serie A, non solo per le giornate in cui il giocatore è stato schierato.
- **Eliminazione diretta.** Nelle finali e semifinali di coppa il punteggio comprende i
  calci di rigore, quindi può non rispecchiare i fantapunti (es. una finale 9-8 con 74
  contro 72,5). È indicato in una nota nel calendario.
- **Squadre che cambiano nome.** Le pagine di stagione mostrano sempre il nome dell'epoca.
  Per l'albo d'oro e l'all-time i nomi vengono uniti secondo `franchigie.json`, che è
  esplicito e modificabile: contiene anche i casi **non** uniti e il perché.
- **Numero di stagione.** Nei backup 2020/21 e 2021/22 il campo `stagione` vale 12 in
  entrambi (errore nell'export originale). Ordinamenti e identificatori usano l'annata,
  che è univoca.

## Sorgenti nel repository

`seasons/` è in `.gitignore`: per impostazione predefinita i backup non finiscono nel
repository, che resta leggero. Se preferisci conservarli assieme al sito, togli quella
riga dal `.gitignore`.
