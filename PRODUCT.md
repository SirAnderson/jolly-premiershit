# PRODUCT

**Archivio storico della lega di fantacalcio Jolly Premiershit.** Sito statico su GitHub
Pages che rende consultabili i backup FMS di tutte le stagioni: classifiche, calendari,
rose e statistiche derivate.

- **register:** product
- **Chi lo usa:** i dieci allenatori della lega, più eventuali curiosi. Nessuna
  autenticazione, nessuna scrittura: è un archivio in sola lettura.
- **Scena d'uso:** telefono in mano la domenica sera dopo i voti, per verificare un dato
  dentro una discussione; oppure dal PC, per confronti fra annate. Da qui la doppia
  palette (chiara e scura, con preferenza di sistema e interruttore) e la priorità
  assoluta alla leggibilità dei numeri.
- **Contenuto = interfaccia:** i dati sono tabellari e densi. La UI serve la lettura;
  non c'è niente da "presentare".

## Cosa deve fare bene

1. **Classifica** di ogni competizione e girone, con statistiche fantapunti, andamento
   casa/fuori e forma recente.
2. **Calendario** per giornata oppure per squadra, con i fantapunti di ogni incontro.
3. **Rose** per squadra e reparto, con crediti pagati e rendimento dei giocatori.
4. **Statistiche** di stagione: primati, punteggi estremi, cammino in classifica.
5. **Albo d'oro e all-time** attraverso tutte le stagioni in archivio.

## Vincoli

- Nessun build step per il sito, nessuna dipendenza runtime, nessuna risorsa esterna:
  deve funzionare da una cartella statica per sempre.
- I dati crescono di una stagione all'anno: aggiungere una stagione è copiare una cartella
  e lanciare un comando.
- Correttezza prima di completezza: se un dato del backup è ambiguo, il sito lo dichiara
  invece di indovinare (vedi le note nel README).
