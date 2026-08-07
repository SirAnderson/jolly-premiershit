#!/usr/bin/env python3
"""Scrive i due documenti della lega a partire da docs/finanze.json.

    python tools/genera-documenti.py            # scrive nella radice del repo
    python tools/genera-documenti.py --stdout   # solo anteprima a schermo

Produce, per ogni stagione in docs/finanze.json:

  Piazzamenti e fantamilioni vinti <stagione>.docx   chi ha vinto cosa e quanto
  Fantamilioni iniziali <finanzia>.docx              il capitale di partenza

Il formato ricalca quello dei documenti storici, che nascono da un incolla di
WhatsApp: Arial 11, nessun grassetto vero, gli asterischi sono testo. Un posto
senza nome resta a bilancio ma senza nessuno a fianco — è la convenzione con
cui la lega segna le coppe vinte dall'altra lega ("1°) - 10 mln."), qui usata
anche per i premi ancora da assegnare.

I numeri non si scrivono qui: arrivano tutti da docs/finanze.json, generato da
tools/genera-finanze.mjs. Per rigenerare tutto:

    node tools/genera-finanze.mjs && python tools/genera-documenti.py
"""

import json
import sys
from pathlib import Path

from docx import Document
from docx.shared import Pt

REPO = Path(__file__).resolve().parent.parent
DATI = REPO / "docs" / "finanze.json"

# Ordine delle sezioni nel documento dei piazzamenti: è quello dei documenti
# storici, e detta anche l'ordine degli addendi nel documento del capitale.
ORDINE = [
    "Campionato", "Coppa Jolly", "Supercoppa Jolly", "Champions League",
    "Coppa Uefa", "Supercoppa Europea", "Mondiale per Club", "FantaMister",
    "Miglior Rosa", "FantaSfiga", "Coppa Intercontinentale",
]


def ordina(premi):
    """Le sezioni note nell'ordine storico, le nuove in coda nell'ordine dato."""
    noti = [p for p in ORDINE if any(c["premio"] == p for c in premi)]
    return noti + [c["premio"] for c in premi if c["premio"] not in ORDINE]


def righe_piazzamenti(st):
    per_premio = {c["premio"]: c for c in st["perCompetizione"]}
    righe = []
    for nome in ordina(st["perCompetizione"]):
        comp = per_premio[nome]
        righe.append(f"*{nome}*")
        for p in comp["posti"]:
            # Nome vuoto = premio non incassato dalla lega: coppa andata alla
            # Zibelliga, oppure posto ancora da assegnare.
            chi = f" {p['squadra']}" if p["squadra"] else ""
            righe.append(f"{p['pos']}°){chi} - {p['mln']} mln.")
        righe.append("")
    for x in st.get("nonDisputate", []):
        righe.append(f"*{x['premio']}*: {x['motivo']}.")
        righe.append("")
    return righe[:-1] if righe and righe[-1] == "" else righe


def righe_capitale(st):
    ordine_premi = ordina(st["perCompetizione"])
    righe = []
    for s in st["sospesi"]:
        posti = ", ".join(f"{p}°" for p in s["posizioni"])
        righe += [
            f"*NOTA* I totali non comprendono il {s['premio']} ({posti}, "
            f"{s['mln']} mln in tutto): non è ancora assegnato.",
            "",
        ]
    # Il tetto al riporto toglie soldi a qualcuno: va scritto, non subito.
    tagliate = [s for s in st["squadre"] if s.get("riportoPerso")]
    if tagliate:
        chi = "; ".join(
            f"{s['nome']} perde {s['riportoPerso']} (residuo {s['residuo']})" for s in tagliate
        )
        righe += [
            f"*NOTA* Riporto massimo {st['limiti']['riportoMax']} mln da regolamento: {chi}.",
            "",
        ]
    d = st.get("divario") or {}
    if d.get("limite") is not None and not d.get("rispettato", True):
        righe += [
            f"*NOTA* Divario {d['valore']} mln fra {d['ricca']['nome']} ({d['ricca']['totale']}) "
            f"e {d['povera']['nome']} ({d['povera']['totale']}): oltre il limite di "
            f"{d['limite']} mln da regolamento, da sistemare.",
            "",
        ]
    # Le squadre in ordine alfabetico, non per capitale: il documento è una
    # lista da spuntare, non una classifica.
    for s in sorted(st["squadre"], key=lambda s: s["nome"]):
        voci = sorted(s["voci"], key=lambda v: (ordine_premi.index(v["premio"]), v["pos"]))
        addendi = [str(st["base"]), str(s["riporto"])] + [str(v["mln"]) for v in voci]
        # Il 10° di campionato vale 0 e non entra tra le voci, ma nei documenti
        # storici lo zero si scrive: è la prova che il piazzamento c'è.
        if not voci:
            addendi.append("0")
        righe += [
            f"*{s['nome'].upper()}*",
            " + ".join(addendi) + " =",
            f"*{s['totale']}*",
            "",
        ]
    return righe[:-1] if righe and righe[-1] == "" else righe


def scrivi(path, righe):
    doc = Document()
    stile = doc.styles["Normal"]
    stile.font.name = "Arial"
    stile.font.size = Pt(11)
    stile.paragraph_format.space_before = Pt(0)
    stile.paragraph_format.space_after = Pt(0)
    for riga in righe:
        doc.add_paragraph(riga)
    doc.save(path)
    return path


def main():
    dati = json.loads(DATI.read_text(encoding="utf8"))
    solo_stdout = "--stdout" in sys.argv

    for st in dati["stagioni"]:
        lavori = [
            (f"Piazzamenti e fantamilioni vinti {st['stagione'].replace('/', '-')}.docx",
             righe_piazzamenti(st)),
            (f"Fantamilioni iniziali {st['finanzia'].replace('/', '-')}.docx",
             righe_capitale(st)),
        ]
        for nome, righe in lavori:
            if solo_stdout:
                print(f"===== {nome}\n" + "\n".join(righe) + "\n")
            else:
                scrivi(REPO / nome, righe)
                print(f"{nome}  ({len(righe)} righe)")

    if not solo_stdout and any(st["sospesi"] for st in dati["stagioni"]):
        print("\nPremi ancora da assegnare (dichiarati nei documenti):")
        for st in dati["stagioni"]:
            for s in st["sospesi"]:
                posti = ", ".join(f"{p}°" for p in s["posizioni"])
                print(f"  {st['stagione']}  {s['premio']} {posti} - {s['mln']} mln")


if __name__ == "__main__":
    main()
