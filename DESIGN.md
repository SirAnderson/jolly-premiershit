# DESIGN

Sistema definito in `docs/styles.css` come custom properties. Registro **product**: una
sola famiglia tipografica, scala rem fissa, colore trattenuto, densità alta.

## Colore

Strategia **restrained**. Le superfici sono neutre pure; il colore porta solo stato e
significato.

| Ruolo | Chiaro | Scuro |
|---|---|---|
| `--bg` | `oklch(1 0 0)` bianco puro | `oklch(0.145 0 0)` nero neutro, croma 0 |
| `--brand` cobalto (hue 230) | `oklch(0.45 0.086 230)` | `oklch(0.75 0.105 230)` |
| `--gold` ottone: vincitori, trofei | `oklch(0.52 0.098 75)` | `oklch(0.81 0.115 82)` |
| `--win` / `--draw` / `--loss` | verde / neutro / rosso | versioni chiare |

- Il cobalto è riservato a selezione, link e colonna ordinata. L'ottone compare solo su
  chi ha vinto qualcosa.
- Gli esiti non sono **mai** solo colore: il chip mostra sempre la lettera V/N/P.
- Contrasti verificati sul rendering reale in entrambi i temi: il rapporto più basso è
  `--ink-3` su `--surface-2` (5,2:1 chiaro, 5,7:1 scuro). Nessuna coppia sotto 4,5:1.
- Il tema viene scritto su `<html data-theme>` da uno script inline prima del primo paint:
  niente lampo bianco in tema scuro e un solo blocco di token per la palette scura.

## Tipografia

Stack di sistema (`Inter` se presente, altrimenti `system-ui`), nessun font remoto.
Scala fissa `0.8125 → 1.875 rem`, rapporto ~1.15. `font-variant-numeric: tabular-nums`
su tutte le celle numeriche, così le colonne restano allineate.

## Layout e componenti

- Contenitore massimo 1400px: le tabelle hanno molte colonne e la densità è un valore.
- **Tabelle**: intestazione sticky, prima colonna (o le prime due) sticky in orizzontale,
  scroll orizzontale confinato dentro `.tablewrap` — il `body` non scorre mai in
  orizzontale. Le colonne secondarie hanno `.hide-sm` e scompaiono sotto 720px.
- **Zone di classifica**: colore sul numero di posizione e velo sulla cella sticky, non
  bordi laterali colorati.
- **Ordinamento**: per tabella, non per vista (`data-table` + `data-sort`), così due
  tabelle nella stessa pagina non si ordinano insieme. Accessibile da tastiera con
  `aria-sort`.
- **Intestazioni raggruppate**: le colonne possono dichiarare un `group`, che genera una
  riga di intestazione con `colspan`. Serve a separare metriche omonime ma diverse —
  "Fantapunti · col modificatore" contro "Punti · senza modificatore" — senza allungare i
  titoli di colonna. La riga di gruppo non è sticky, quella dei titoli sì.
- **Stato nell'URL**: competizione, girone, giornata, squadra e ricerca vivono nell'hash,
  quindi ogni vista è un link condivisibile. Dopo il re-render `route()` ripristina focus
  e cursore del campo di ricerca.
- Ogni controllo ha default, hover, focus-visible e disabled. Skeleton al primo
  caricamento, stati vuoti che spiegano cosa fare.

## Cosa non c'è

Niente pannelli di spiegazione: come un dato è calcolato o da dove arriva sta nel README,
non nell'interfaccia. Le informazioni che servono a leggere una tabella vivono nei `title`
delle intestazioni, nelle etichette di gruppo e nei sottotitoli delle sezioni. I caveat che
riguardano la correttezza di una singola riga (undici non ricostruiti, voti assenti) stanno
dentro la riga o il pannello che riguardano, non in una nota a fondo pagina.

## Motion

150–200 ms, `cubic-bezier(0.22, 1, 0.36, 1)`. Solo cambio vista (dissolvenza di 3px) e
transizioni di stato dei controlli. `prefers-reduced-motion` azzera tutto.
