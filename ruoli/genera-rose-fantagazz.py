# -*- coding: utf-8 -*-
"""Trasposizione delle rose FCM sul listone Fantacalcio.it (Fantagazzetta).

Legge le tre fonti in questa cartella:
  - ruoli-fcm.xlsx        elenco completo giocatori FCM 2026/27 (foglio "Ruoli e
                          Primavera", colonne A-C: il foglio "Ruoli" contiene solo
                          formule di filtro, vuote senza ricalcolo)
  - ruoli-fantagazz.xlsx  Quotazioni Fantacalcio 2026/27 (foglio "Tutti")
  - rose-fcm.html         export ReVo delle rose a fine stagione

e scrive:
  - rose-fantagazz.xlsx        un foglio per fantasquadra + riepilogo + confronto
  - ../docs/rose-fantagazz.json  i dati per la pagina "Rose 2026/27" del sito.
                                 Sta in docs/ e NON in docs/data/, perche' il
                                 build (tools/build.mjs) svuota docs/data/ a ogni
                                 run e questo file non viene da un backup.

L'abbinamento dei nomi ("COGNOME Nome" FCM contro "Cognome I." Fantagazzetta) e'
un'assegnazione uno-a-uno con punteggio: cognome esatto > cognome composto,
stessa squadra > squadra diversa, iniziale confermata > assente. Due regole dure
pagate sui casi reali: un portiere non si abbina mai a un giocatore di movimento
(Terracciano Pietro/Filippo, Vasquez Johan/Devis), e un'iniziale che contraddice
il nome vale solo con stessa squadra + stesso ruolo (Perez "K."=Kike/Enrique,
Vitinha "O."=Oliveira). I giocatori assenti dal listone restano dichiarati
"non quotati", mai indovinati.

Richiede Python 3 + openpyxl. Uso:  python genera-rose-fantagazz.py
"""
import collections
import html as htmllib
import json
import os
import re
import unicodedata

import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

BASE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.normpath(os.path.join(BASE, '..', 'docs'))

# ----------------------------------------------------------------- lettura

def leggi_fcm():
    wb = openpyxl.load_workbook(os.path.join(BASE, 'ruoli-fcm.xlsx'), data_only=True)
    ws = wb['Ruoli e Primavera']
    out = []
    for row in ws.iter_rows(min_row=10, values_only=True):
        nome, ruolo, squadra = row[0], row[1], row[2]
        if nome and ruolo and squadra:
            out.append((str(nome).strip(), str(ruolo).strip(), str(squadra).strip()))
    return out

def leggi_fg():
    wb = openpyxl.load_workbook(os.path.join(BASE, 'ruoli-fantagazz.xlsx'), data_only=True)
    ws = wb['Tutti']
    out = []
    for row in ws.iter_rows(min_row=3, values_only=True):
        if row[0] is None:
            continue
        out.append({'id': row[0], 'r': row[1], 'nome': str(row[3]).strip(),
                    'squadra': str(row[4]).strip(), 'qta': row[5], 'fvm': row[11]})
    return out

def leggi_rose():
    testo = open(os.path.join(BASE, 'rose-fcm.html'), encoding='utf-8').read()
    righe = re.findall(r'<tr>\s*((?:<td>.*?</td>\s*)+)</tr>', testo, flags=re.S)
    out = []
    for r in righe:
        celle = [htmllib.unescape(re.sub(r'\s+', ' ', c).strip())
                 for c in re.findall(r'<td>(.*?)</td>', r, flags=re.S)]
        if len(celle) == 8:
            out.append(celle)  # fantasquadra, presidente, ruolo, giocatore, team, costo, anni, stato
    return out

# ------------------------------------------------------------- abbinamento

def norm(s):
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = s.lower().replace("'", '').replace('`', '')
    return re.sub(r'\s+', ' ', s).strip()

def fcm_split(nome):
    """Nei dati FCM il cognome e' in maiuscolo e precede il nome."""
    toks = nome.split()
    cognome, resto = [], []
    for t in toks:
        if not resto and t == t.upper() and re.search(r'[A-Z]', unicodedata.normalize('NFKD', t)):
            cognome.append(t)
        else:
            resto.append(t)
    return norm(' '.join(cognome)), norm(' '.join(resto))

INIT_RE = re.compile(r'^([A-Za-zÀ-ÿ]{1,3}\.)+$')

def fg_split(nome):
    """'Martinez Jo.' -> ('martinez', ['jo']); 'Ederson D.S.' -> ('ederson', ['d','s'])."""
    toks = nome.split()
    iniz = []
    while len(toks) > 1 and INIT_RE.fullmatch(toks[-1]):
        iniz.insert(0, toks.pop())
    parti = []
    for t in iniz:
        parti += [norm(p) for p in t.split('.') if p]
    return norm(' '.join(toks)), parti

def iniziali(parti, parole_str):
    """1 = confermate, 0 = assenti, -1 = in contraddizione."""
    if not parti:
        return 0
    parole = parole_str.split()
    for p in parti:
        ok = any(w.startswith(p) for w in parole)
        if not ok and len(p) > 1:
            # 'hj' puo' essere Hamed Junior: iniziali di piu' parole consecutive
            ok = p in ''.join(w[0] for w in parole)
        if not ok:
            return -1
    return 1

# particelle troppo corte o comuni per reggere da sole un cognome composto
PARTICELLE = {'el', 'al', 'de', 'di', 'da', 'del', 'dos', 'van', 'der', 'le', 'la', 'den', 'dal'}

def abbina(fcm, fg):
    """Assegnazione uno-a-uno per punteggio decrescente. Ritorna {indice fcm: (giocatore fg, nota)}."""
    candidati = []
    for i, (nome, ruolo, squadra) in enumerate(fcm):
        cognome, nome_proprio = fcm_split(nome)
        tsq = norm(squadra)
        toks = cognome.split()
        for p in fg:
            if p['sur'] == cognome:
                s_cognome = 100
            elif toks and p['sur'] == toks[0] and toks[0] not in PARTICELLE and len(toks[0]) >= 3:
                s_cognome = 60   # MOTA CARVALHO -> Mota
            elif p['sur'].split() and cognome == p['sur'].split()[0] and len(cognome) >= 3 and cognome not in PARTICELLE:
                s_cognome = 60   # caso inverso
            else:
                continue
            if (ruolo == 'P') != (p['r'] == 'P'):
                continue  # un portiere non diventa mai giocatore di movimento
            stessa_squadra = norm(p['squadra']) == tsq
            extra = ' '.join(toks[1:]) if s_cognome == 60 and p['sur'] == toks[0] else ''
            stato = iniziali(p['init'], (nome_proprio + ' ' + extra).strip() or cognome)
            if stato == -1:
                # l'iniziale contraddice il nome: accettabile solo se tutto il resto combacia
                if not (stessa_squadra and p['r'] == ruolo and s_cognome == 100):
                    continue
                punti, nota = s_cognome + 50 + 20 - 40, 'iniziale non combacia'
            else:
                punti = s_cognome + (50 if stessa_squadra else 0) + (30 if stato == 1 else 0) + (20 if p['r'] == ruolo else 0)
                nota = '' if stessa_squadra else 'cambio squadra'
            if not stessa_squadra and stato == 0 and s_cognome < 100:
                continue  # cognome parziale, altra squadra, nessuna iniziale: troppo debole
            candidati.append((punti, i, p, nota))

    candidati.sort(key=lambda x: -x[0])
    per_fcm, presi = {}, set()
    for punti, i, p, nota in candidati:
        if i in per_fcm or p['id'] in presi:
            continue
        per_fcm[i] = (p, nota)
        presi.add(p['id'])
    return per_fcm

# ------------------------------------------------------------------- rose

CODICI = {'ATA': 'Atalanta', 'BOL': 'Bologna', 'CAG': 'Cagliari', 'COM': 'Como',
          'CRE': 'Cremonese', 'FIO': 'Fiorentina', 'GEN': 'Genoa', 'HEL': 'Verona',
          'INT': 'Inter', 'JUV': 'Juventus', 'LAZ': 'Lazio', 'LEC': 'Lecce',
          'MIL': 'Milan', 'NAP': 'Napoli', 'PAR': 'Parma', 'PIS': 'Pisa',
          'ROM': 'Roma', 'SAS': 'Sassuolo', 'TOR': 'Torino', 'UDI': 'Udinese',
          '{EL': 'estero', '{SE': 'estero'}
ORDINE_RUOLO = {'P': 0, 'D': 1, 'C': 2, 'A': 3}
NOME_RUOLO = {'P': 'Portieri', 'D': 'Difensori', 'C': 'Centrocampisti', 'A': 'Attaccanti'}

def trasponi(rose, fcm, per_fcm, fg_per_id):
    """Solo le righe con Stato 'Rosa': i venduti non fanno piu' parte delle rose
    (e comparirebbero due volte quando venduti a un'altra fantasquadra)."""
    fcm_per_nome = {norm(nome): i for i, (nome, _, _) in enumerate(fcm)}
    squadre = collections.OrderedDict()
    venduti = collections.Counter()
    for fanta, pres, ruolo, gioc, codice, costo, anni, stato in rose:
        if stato != 'Rosa':
            venduti[fanta] += 1
            continue
        if ruolo == 'P':
            continue  # i portieri sono fuori dai rinnovi: non si vincolano ne' si opzionano
        voce = {'ruoloFcm': ruolo, 'nomeFcm': gioc, 'team': CODICI.get(codice, codice),
                'costo': int(costo), 'anni': int(anni), 'fgp': None, 'nota': ''}
        i = fcm_per_nome.get(norm(gioc))
        if i is not None and i in per_fcm:
            voce['fgp'], voce['nota'] = per_fcm[i]
        squadre.setdefault(fanta, {'presidente': pres, 'giocatori': []})['giocatori'].append(voce)

    def chiave(v):
        # Si raggruppa per ruolo sul listone nuovo (e' con quello che si giochera');
        # chi non e' a listino non ne ha uno e resta nel gruppo del ruolo FCM.
        r = v['fgp']['r'] if v['fgp'] else v['ruoloFcm']
        qta = v['fgp']['qta'] if v['fgp'] else -1
        return (ORDINE_RUOLO.get(r, 9), 0 if v['fgp'] else 1, -(qta or 0), v['nomeFcm'])

    for s in squadre.values():
        s['giocatori'].sort(key=chiave)
    return squadre, venduti

# ------------------------------------------------------------------ output

def scrivi_json(squadre, percorso):
    dati = {'stagione': '2026/27', 'squadre': []}
    for fanta, s in squadre.items():
        giocatori = []
        for v in s['giocatori']:
            p = v['fgp']
            giocatori.append({
                'r': p['r'] if p else None,
                'nomeFg': p['nome'] if p else None,
                'squadra': p['squadra'] if p else v['team'],
                'qta': p['qta'] if p else None,
                'fvm': p['fvm'] if p else None,
                'ruoloFcm': v['ruoloFcm'],
                'nome': v['nomeFcm'],
                'costo': v['costo'],
                'anni': v['anni'],
                'nota': v['nota'],
            })
        dati['squadre'].append({'nome': fanta, 'presidente': s['presidente'], 'giocatori': giocatori})
    with open(percorso, 'w', encoding='utf-8') as f:
        json.dump(dati, f, ensure_ascii=False, separators=(',', ':'))
    return dati

def scrivi_xlsx(squadre, venduti, fcm, per_fcm, percorso):
    F = lambda **kw: Font(name='Arial', **kw)
    HDR = PatternFill('solid', fgColor='1F4E5F')
    CAMBIO = PatternFill('solid', fgColor='FFF2A8')
    NQ = PatternFill('solid', fgColor='F2F2F2')
    GRUPPO = PatternFill('solid', fgColor='DCE6F1')
    CONTRATTO = PatternFill('solid', fgColor='F5CBCB')  # rosso: non vincolabile, contratto in corso
    sottile = Side(style='thin', color='BFBFBF')
    BORDO = Border(left=sottile, right=sottile, top=sottile, bottom=sottile)
    CENTRO = Alignment(horizontal='center')

    def intestazione(ws, riga, titoli, larghezze):
        for c, (t, w) in enumerate(zip(titoli, larghezze), 1):
            cella = ws.cell(row=riga, column=c, value=t)
            cella.font = F(bold=True, color='FFFFFF', size=10)
            cella.fill = HDR
            cella.border = BORDO
            cella.alignment = CENTRO
            ws.column_dimensions[get_column_letter(c)].width = w

    wb = openpyxl.Workbook()

    ws = wb.active
    ws.title = 'Riepilogo'
    ws['A1'] = 'Rose Jolly Premiershit trasposte su Fantacalcio.it (Fantagazzetta) — stagione 2026/27'
    ws['A1'].font = F(bold=True, size=13)
    ws['A2'] = 'Fonti: rose-fcm.html (rose FCM/ReVo a fine stagione, solo giocatori con Stato "Rosa"), ruoli-fantagazz.xlsx (Quotazioni Fantacalcio 2026/27).'
    ws['A3'] = 'I giocatori con Stato "Venduto" non fanno piu’ parte delle rose e sono esclusi.'
    for r in (2, 3):
        ws.cell(row=r, column=1).font = F(italic=True, size=9, color='595959')
    ws['A4'] = 'Rinnovi: si porta un giocatore nel 2026/27 con 1 vincolo per ruolo + 1 opzione in tutto, solo se a listino e col contratto in scadenza (1 anno).'
    ws['A4'].font = F(italic=True, size=9, color='595959')
    ws['A5'] = 'Legenda'
    ws['A5'].font = F(bold=True, size=11)
    ws['A6'] = 'Cambio di ruolo tra FCM e Fantagazzetta'
    ws['A6'].fill = CAMBIO
    ws['A6'].font = F(size=10)
    ws['A7'] = 'Rimosso dal listone Fantagazzetta 2026/27: non vincolabile (svincolato d’ufficio sulla nuova piattaforma)'
    ws['A7'].fill = CONTRATTO
    ws['A7'].font = F(italic=True, size=10, color='808080', strike=True)
    ws['A8'] = 'Sotto contratto (più di un anno): resta in rosa senza usare vincolo né opzione, non è più vincolabile'
    ws['A8'].fill = CONTRATTO
    ws['A8'].font = F(size=10)
    ws['A9'] = 'I portieri non compaiono: sono fuori dai rinnovi'
    ws['A9'].font = F(size=10, color='808080')
    ws.column_dimensions['A'].width = 30

    intestazione(ws, 11, ['Fantasquadra', 'Presidente', 'Giocatori', 'Quotati FG', 'Vincolabili', 'Sotto contratto', 'Cambi ruolo', 'Non quotati', 'Venduti esclusi'],
                 [26, 22, 11, 11, 11, 14, 12, 12, 15])
    r = 12
    for fanta, s in squadre.items():
        lst = s['giocatori']
        quot = sum(1 for v in lst if v['fgp'])
        vinc = sum(1 for v in lst if v['fgp'] and v['anni'] == 1)
        plur = sum(1 for v in lst if v['fgp'] and v['anni'] > 1)
        cambi = sum(1 for v in lst if v['fgp'] and v['fgp']['r'] != v['ruoloFcm'])
        for c, val in enumerate([fanta, s['presidente'], len(lst), quot, vinc, plur, cambi, len(lst) - quot, venduti.get(fanta, 0)], 1):
            cella = ws.cell(row=r, column=c, value=val)
            cella.font = F(size=10)
            cella.border = BORDO
            if c >= 3:
                cella.alignment = CENTRO
        r += 1

    ws = wb.create_sheet('Confronto ruoli')
    ws['A1'] = 'Cambi di ruolo FCM → Fantagazzetta (intero listone, non solo giocatori in rosa)'
    ws['A1'].font = F(bold=True, size=12)
    ws['A2'] = 'Confronto tra ruoli-fcm.xlsx (elenco completo) e ruoli-fantagazz.xlsx.'
    ws['A2'].font = F(italic=True, size=9, color='595959')
    intestazione(ws, 4, ['Giocatore (FCM)', 'Ruolo FCM', 'Squadra (FCM)', 'Nome listone FG', 'Ruolo FG', 'Squadra (FG)', 'Note'],
                 [32, 10, 14, 22, 10, 14, 26])
    diffs = []
    for i, (nome, ruolo, squadra) in enumerate(fcm):
        if i not in per_fcm:
            continue
        p, nota = per_fcm[i]
        if p['r'] != ruolo:
            diffs.append((nome, ruolo, squadra, p['nome'], p['r'], p['squadra'], nota))
    diffs.sort(key=lambda x: (ORDINE_RUOLO[x[1]], ORDINE_RUOLO[x[4]], x[0]))
    r = 5
    for riga in diffs:
        for c, val in enumerate(riga, 1):
            cella = ws.cell(row=r, column=c, value=val)
            cella.font = F(size=10)
            cella.border = BORDO
            if c in (2, 5):
                cella.alignment = CENTRO
                cella.fill = CAMBIO
                cella.font = F(bold=True, size=10)
        r += 1
    ws.freeze_panes = 'A5'

    TITOLI = ['Ruolo FG', 'Nome listone FG', 'Squadra 26/27', 'Qt.A', 'FVM', 'Ruolo FCM', 'Giocatore (rosa FCM)', 'Costo', 'Anni contratto', 'Rinnovo', 'Note']
    LARGHEZZE = [9, 22, 14, 7, 7, 10, 34, 8, 13, 15, 30]
    for fanta, s in squadre.items():
        lst = s['giocatori']
        ws = wb.create_sheet(fanta[:31])
        ws['A1'] = fanta
        ws['A1'].font = F(bold=True, size=13)
        ws['B1'] = 'Presidente: ' + s['presidente']
        ws['B1'].font = F(italic=True, size=10, color='595959')
        intestazione(ws, 3, TITOLI, LARGHEZZE)
        r, ruolo_corrente = 4, None
        for v in lst:
            ruolo_gruppo = v['fgp']['r'] if v['fgp'] else v['ruoloFcm']
            if ruolo_gruppo != ruolo_corrente:
                ruolo_corrente = ruolo_gruppo
                ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=len(TITOLI))
                g = ws.cell(row=r, column=1, value=NOME_RUOLO.get(ruolo_corrente, ruolo_corrente))
                g.font = F(bold=True, size=10, color='1F4E5F')
                g.fill = GRUPPO
                r += 1
            cambio = bool(v['fgp']) and v['fgp']['r'] != v['ruoloFcm']
            pluriennale = v['anni'] > 1
            if not v['fgp']:
                rinnovo = 'non a listino'
            elif pluriennale:
                rinnovo = 'sotto contratto'
            else:
                rinnovo = 'vincolabile'
            note = []
            if not v['fgp']:
                note.append('non quotato su Fantagazzetta 26/27' + (': il contratto pluriennale non basta' if pluriennale else ''))
            else:
                if pluriennale:
                    note.append('contratto in corso: resta senza usare vincolo né opzione')
                if cambio:
                    note.append('cambio ruolo %s → %s' % (v['ruoloFcm'], v['fgp']['r']))
                if v['nota'] == 'cambio squadra':
                    note.append('trasferito: ora %s' % v['fgp']['squadra'])
                elif v['nota']:
                    note.append('abbinamento da verificare (%s)' % v['nota'])
            valori = [v['fgp']['r'] if v['fgp'] else '—',
                      v['fgp']['nome'] if v['fgp'] else '—',
                      v['fgp']['squadra'] if v['fgp'] else v['team'],
                      v['fgp']['qta'] if v['fgp'] else None,
                      v['fgp']['fvm'] if v['fgp'] else None,
                      v['ruoloFcm'], v['nomeFcm'], v['costo'], v['anni'], rinnovo, '; '.join(note)]
            for c, val in enumerate(valori, 1):
                cella = ws.cell(row=r, column=c, value=val)
                cella.border = BORDO
                cella.font = F(size=10)
                if c in (1, 4, 5, 6, 8, 9, 10):
                    cella.alignment = CENTRO
                if not v['fgp']:
                    # rosso come ogni non vincolabile, barrato perche' rimosso
                    cella.fill = CONTRATTO
                    cella.font = F(size=10, italic=True, color='808080', strike=True)
                elif cambio and c in (1, 6):
                    cella.fill = CAMBIO
                    cella.font = F(size=10, bold=True)
                if v['fgp'] and pluriennale and c in (9, 10):
                    cella.fill = CONTRATTO
                    cella.font = F(size=10, bold=True)
            r += 1
        ws.freeze_panes = 'A4'

    wb.save(percorso)

# -------------------------------------------------------------------- main

def main():
    fcm = leggi_fcm()
    fg = leggi_fg()
    rose = leggi_rose()
    for p in fg:
        p['sur'], p['init'] = fg_split(p['nome'])
    per_fcm = abbina(fcm, fg)
    fg_per_id = {p['id']: p for p in fg}
    squadre, venduti = trasponi(rose, fcm, per_fcm, fg_per_id)

    json_path = os.path.join(DOCS, 'rose-fantagazz.json')
    xlsx_path = os.path.join(BASE, 'rose-fantagazz.xlsx')
    scrivi_json(squadre, json_path)
    scrivi_xlsx(squadre, venduti, fcm, per_fcm, xlsx_path)

    tot = sum(len(s['giocatori']) for s in squadre.values())
    quot = sum(1 for s in squadre.values() for v in s['giocatori'] if v['fgp'])
    cambi = sum(1 for s in squadre.values() for v in s['giocatori'] if v['fgp'] and v['fgp']['r'] != v['ruoloFcm'])
    print('abbinati %d/%d giocatori FCM al listone (%d nel listone)' % (len(per_fcm), len(fcm), len(fg)))
    print('rose: %d giocatori, %d quotati, %d cambi di ruolo, %d non quotati' % (tot, quot, cambi, tot - quot))
    print('scritto', json_path)
    print('scritto', xlsx_path)

if __name__ == '__main__':
    main()
