# Dagscherm

Een simpel, rustig scherm voor iemand met dementie. Het laat groot zien welke dag het is, het dagdeel (ochtend / middag / avond), de datum en de tijd, met daaronder één kort bericht. 's Nachts wordt het scherm donker en staat er alleen "Nacht". Tussendoor kunnen familiefoto's in beeld komen.

De familie beheert alles via een apart portaal: berichten plaatsen, de verblijfplaats aanpassen en foto's toevoegen.

| Adres | Voor wie |
|---|---|
| `http://<server>:3000/` | het scherm (fotolijst, tablet, oude monitor) |
| `http://<server>:3000/beheer` | de familie (werkt op telefoon en computer) |

## Starten

Alleen [Node.js](https://nodejs.org) 18 of nieuwer nodig, verder niets te installeren.

```powershell
$env:BEHEER_WACHTWOORD = "kies-een-goed-wachtwoord"; npm start
```

Zonder `BEHEER_WACHTWOORD` is het wachtwoord `dagscherm`. Stel er altijd een in zodra het scherm buiten je eigen computer bereikbaar is.

### Instellingen (omgevingsvariabelen)

| Variabele | Standaard | Betekenis |
|---|---|---|
| `PORT` | `3000` | poort van de server |
| `BEHEER_WACHTWOORD` | `dagscherm` | wachtwoord voor `/beheer` |
| `SCHERM_SLEUTEL` | *(leeg)* | als ingesteld: het scherm werkt alleen na één keer openen met `/?sleutel=<sleutel>` (daarna onthouden). Handig als de server op internet staat, zodat foto's niet openbaar zijn. |
| `DATA_DIR` | `./data` | waar berichten en foto's worden bewaard |

## Wat het scherm toont

1. **'s Nachts** (instelbaar, standaard 22:00–07:00): zwart scherm met "Nacht", de nachttekst ("Je kunt rustig slapen.") en de verblijfplaats ("Je bent thuis.").
2. **Overdag**, als er een gepland bericht actief is (op een bepaald moment, of op vaste tijden zoals "Het avondeten is beneden" van 17:00 tot 18:30): alleen die berichten.
3. **Anders**: de verblijfplaats ("Je bent in het ziekenhuis.") afgewisseld met de geruststellende "altijd"-berichten.
4. Na elke ronde berichten komt één foto in beeld (uit te zetten per foto of in het geheel).

In berichten kun je een woord **dik** maken door het tussen `**twee sterretjes**` te zetten. Lange teksten worden automatisch kleiner zodat ze passen.

## Het scherm inrichten

- Open de schermpagina in een browser in kioskmodus, bijvoorbeeld op een Raspberry Pi:
  `chromium --kiosk --noerrdialogs --disable-infobars http://localhost:3000/`
- Op een tablet: open de pagina en tik één keer om volledig scherm te krijgen. De pagina vraagt de browser om het scherm aan te houden.
- **Android-tablet met [Fully Kiosk Browser](https://www.fully-kiosk.com)** (aanrader): zet als *Start URL* de volledige link mét `?sleutel=…`, zet *Kiosk Mode*, *Keep Screen On* en *Start on Boot* aan, en zet onder *Advanced Web Settings* de **JavaScript Interface** aan (Plus-licentie). Dan regelt het scherm zelf de helderheid: overdag en 's nachts apart instelbaar in `/beheer` → Instellingen. In andere browsers doet die instelling niets.
- Het scherm haalt elke 20 seconden nieuwe gegevens op en blijft het laatst bekende tonen als de verbinding even weg is. Een klein rood stipje rechtsonder betekent dat de server al meer dan 10 minuten niet bereikt is.
- Als je de schermpagina bijwerkt, herlaadt het scherm zichzelf.

## Testen

Met `?nu=` kun je een ander tijdstip nabootsen, bijvoorbeeld de nacht:
`http://localhost:3000/?preview=1&nu=2026-12-04T23:30`

## Bereikbaar maken voor de familie

De familie moet `/beheer` van buitenaf kunnen openen. Twee eenvoudige manieren:

- **Server thuis** (bijvoorbeeld de Raspberry Pi die ook het scherm aanstuurt) en [Tailscale](https://tailscale.com) op de telefoons van de familie: niets open op internet.
- **Klein servertje online** (VPS, Fly.io, Railway) met HTTPS ervoor, `BEHEER_WACHTWOORD` en `SCHERM_SLEUTEL` ingesteld en `DATA_DIR` op blijvende opslag.

Alle gegevens staan in `data/db.json` en `data/fotos/`; maak daar af en toe een kopie van.
