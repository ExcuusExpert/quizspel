# Kerstquiz 2026 - De Lytse Wierren

Een live kerstquiz voor twee teams: **Team Rood** en **Team Blauw**. De quiz draait op Cloudflare Workers. De host bedient het spel vanaf een iPad, beide teams gebruiken een ASUS ExpertBook-laptop met touchscreen, een telefoon speelt de muziekfragmenten af en een televisie toont het welkomstscherm en het live scorebord.

## 1. Apparaten en pagina's

| Apparaat | Pagina / functie |
|---|---|
| Televisie | Eerst `/welkom.html`; na START SPEL opent `/score` |
| iPad van de quizmaster | `/host` - hostscherm en spelbediening; vereist de host-pincode |
| ASUS ExpertBook met touchscreen - Team Rood | `/team-rood` - buzzer, Flappy Challenge en tekenveld |
| ASUS ExpertBook met touchscreen - Team Blauw | `/team-blauw` - buzzer, Flappy Challenge en tekenveld |
| Telefoon | Speelt de vooraf klaargezette muziekfragmenten met piep af; staat los van de quizsoftware |

De actieve publieke basis-URL is:

```text
https://quizspel.hesselh.workers.dev
```

Daarmee zijn de volledige adressen:

```text
Welkomstscherm:  https://quizspel.hesselh.workers.dev/welkom.html
Hostscherm:      https://quizspel.hesselh.workers.dev/host
Scorebord:       https://quizspel.hesselh.workers.dev/score
Team Rood:       https://quizspel.hesselh.workers.dev/team-rood
Team Blauw:      https://quizspel.hesselh.workers.dev/team-blauw
```

**Let op:** de hoofdpagina `/` stuurt door naar `/host`. Het welkomstscherm staat op `/welkom.html`. De START SPEL-knop op het welkomstscherm opent `/score`.

## 2. Wat zit er in het spel?

De quiz bevat **13 onderdelen**:

### Tien gewone onderwerpen - 50 vragen

Elk onderwerp heeft vijf vragen.

1. Atletiek
2. Fietsen
3. Schaatsen
4. Muziek
5. Nederland
6. De regering
7. Bergen
8. Friesland
9. Kerst
10. 21e eeuw

### Drie speciale onderdelen

11. **Flappy Challenge** - beide teams spelen op hun eigen laptop, ieder drie pogingen.
12. **Tekenronde** - vijf tekenopdrachten, met 40 seconden per opdracht.
13. **De finale** - een gezamenlijk kerstkunstwerk van drie minuten.

De host kan de eerste twaalf onderdelen in een eigen volgorde kiezen. De finale is automatisch geblokkeerd totdat alle andere twaalf onderdelen zijn afgerond.

## 3. Spelregels en puntentelling

### Gewone vragen

- Per onderwerp beantwoorden dezelfde twee spelers vijf vragen: één speler voor Team Rood en één speler voor Team Blauw.
- De host leest de vraag voor vanaf de iPad.
- De eerste speler die op de actieve buzzer drukt, krijgt het antwoordrecht.
- Goed antwoord: het team dat als eerste drukte krijgt **1 punt**.
- Fout antwoord: het andere team krijgt **1 punt**. De quiz gaat daarna direct door naar de volgende vraag; er is in deze build geen tweede buzzerkans voor het andere team.
- Buzzer resetten: de buzzer gaat voor dezelfde vraag opnieuw open. Gebruik dit bijvoorbeeld bij een onbedoelde druk.
- Overslaan: geen punten; de quiz gaat door naar de volgende vraag.
- De host kan het antwoord op de iPad zichtbaar maken met **Toon antwoord**. Het antwoord wordt niet naar de teamschermen gestuurd.

### Muziekonderwerp

De muziekvragen zijn gewone quizvragen met dezelfde buzzer- en puntentelling. De eerste drie vragen verwijzen naar een liedje en een tekstfragment na de piep. De muziek wordt **niet** vanuit de quizwebsite afgespeeld: gebruik hiervoor de aparte telefoon met de voorbereide geluidsfragmenten. De muziekbediener start en stopt de fragmenten handmatig. Vraag 4 en 5 zijn gewone kennisvragen.

### Flappy Challenge

- Beide teams spelen op hun eigen ASUS ExpertBook.
- Elk team krijgt drie pogingen.
- Tik op **Start poging** en tik daarna op het speelveld om het vogeltje te laten vliegen.
- De beste afstand van de drie pogingen telt.
- De server vergelijkt de twee beste afstanden zodra beide teams drie pogingen hebben voltooid.
- De winnaar krijgt automatisch **5 punten**. Bij gelijke beste afstand krijgt geen team punten.

**Technische toelichting bij deze build:** de code bevat nog oude hostknoppen voor het handmatig kiezen van een Flappy-winnaar, maar de actieve Worker zet de uitslag direct automatisch vast zodra beide teams drie pogingen hebben voltooid. De status waarin die handmatige knoppen zichtbaar zouden worden (`flappy-review`) wordt in de huidige Worker niet aangemaakt. Reken daarom op automatische puntentoekenning; de host hoeft geen Flappy-winnaar te kiezen.

### Tekenronde

De vijf opdrachten staan in `shared/questions.js`:

1. Een klapschaats
2. Een kerstboom
3. Een fiets
4. Een sneeuwpop
5. Een rendier

Per opdracht:

- Beide teams zien dezelfde opdracht op hun eigen laptop.
- De teams krijgen **40 seconden** om te tekenen.
- Teken rechtstreeks met een vinger of stylus op het touchscreen. Een muis of touchpad kan ook werken.
- De knoppen **Ongedaan maken** en **Wissen** zijn beschikbaar.
- Na de timer bekijkt de host de tekeningen op de iPad en op het scorebord.
- Team Rood wint: 1 punt voor Rood. Team Blauw wint: 1 punt voor Blauw. Gelijkspel: geen punten.
- De host kiest daarna **Volgende tekening**. Na de vijfde opdracht keert het spel terug naar het onderwerpenoverzicht.

### De finale

- De finale kan pas starten wanneer alle andere twaalf onderdelen zijn afgerond.
- De twee teams worden opgeheven: iedereen doet samen mee.
- Leg één groot vel papier en één stift klaar.
- Opdracht: teken samen de meest overdreven kerstboom ooit.
- De totale tijd is **3 minuten**. Dat zijn **18 beurten van 10 seconden**.
- Na elke 10 seconden geeft de tekenaar de stift direct door.
- Niet overleggen.
- De host start de timer op de iPad. Pauzeren, hervatten en resetten kan ook.
- De televisie toont dezelfde timer en het huidige beurt-nummer.
- De finale levert **geen punten** op. Na afloop drukt de host op **Finale afronden**; daarna verschijnt de eindstand.

## 4. Touchscreenbediening op de ASUS ExpertBooks

De team-pagina's ondersteunen aanraking via pointer-events:

- **Buzzer:** tik op de grote teamknop zodra deze actief is. De registratie gebeurt direct bij aanraking. Spatiebalk en Enter werken ook.
- **Flappy:** tik op Start poging. Tik tijdens de poging op het canvas om omhoog te vliegen.
- **Tekenen:** teken met je vinger of stylus op het witte tekenvlak. Het tekenvlak gebruikt touchbediening zonder dat de pagina gaat scrollen.
- **Volledig scherm:** gebruik het schermvullend-icoon op de team-pagina als dit zichtbaar is. In een desktopbrowser kan F11 ook helpen.

Gebruik per team één laptop en één tabblad. Een tweede verbinding met dezelfde teamrol vervangt de eerdere verbinding.

## 5. Klaarzetten voor de quizavond

1. Sluit de televisie aan en open `/welkom.html`.
2. Open op de iPad `/host` en log in met de host-pincode.
3. Open op de rode ASUS ExpertBook `/team-rood`.
4. Open op de blauwe ASUS ExpertBook `/team-blauw`.
5. Controleer op de iPad of beide teams **Verbonden - klaar** tonen.
6. Open op de televisie met de START SPEL-knop het scorebord `/score`.
7. Test beide buzzers, controleer het geluid en test op beide laptops kort het touchscreen.
8. Leg de telefoon met de muziekfragmenten klaar en controleer de juiste afspeelvolgorde en het volume.
9. Leg voor de tekenfinale papier en een stift klaar.
10. Klik op de iPad op **Nieuw spel** en bevestig dit alleen als je bewust alle scores en voortgang wilt wissen. Doe dit vóór de quiz begint.

## 6. Hostbediening en herstel

- **Nieuw spel:** wist scores, voortgang en de huidige ronde. Alleen gebruiken vóór de start of wanneer bewust opnieuw begonnen wordt.
- **Plus/min bij de scores:** corrigeert handmatig een punt. Een score kan niet lager dan nul worden.
- **Toon antwoord:** toont het antwoord op het iPad-hostscherm.
- **Buzzer resetten:** activeert dezelfde vraag opnieuw zonder punten toe te kennen.
- **Overslaan:** gaat zonder punten naar de volgende vraag.
- **Lichtbediening:** de knoppen Normaal en Uit zijn zichtbaar. Ze sturen alleen een lamp aan wanneer de optionele Tuya-configuratie aanwezig is.

### Als een team offline raakt

1. Controleer de internetverbinding van de betreffende laptop.
2. Wacht kort; de team-pagina probeert automatisch opnieuw te verbinden.
3. Controleer of het juiste teamadres openstaat.
4. Gebruik slechts één tabblad per team. Open je hetzelfde teamadres op een ander apparaat of in een nieuwe sessie, dan wordt de vorige verbinding vervangen.
5. Controleer op het hostscherm of het team weer **Verbonden - klaar** toont.

Als het scorebord op de televisie niet meer ververst, controleer dan de internetverbinding en laad `/score` opnieuw. Het scorebord haalt de actuele status ongeveer iedere seconde op.

## 7. Installeren en lokaal testen

Benodigd: Node.js (LTS), npm en een Cloudflare-account.

```bash
npm install
```

Maak eerst een `.gitignore` in de projecthoofdmap (de aangeleverde ZIP bevat nog geen `.gitignore`):

```gitignore
node_modules/
.dev.vars
.wrangler/
```

Maak daarna zelf een bestand `.dev.vars` voor lokaal gebruik:

```text
HOST_PIN=kies-een-eigen-pincode
```

Dit project bevat geen `.dev.vars.example`; maak `.dev.vars` dus handmatig aan. Zet dit bestand niet in Git en deel de pincode niet met spelers.

Start de lokale ontwikkelserver:

```bash
npm run dev
```

Open vervolgens `http://localhost:8787/host`. Voor een test vanaf andere apparaten op hetzelfde lokale netwerk:

```bash
npx wrangler dev --ip 0.0.0.0
```

Gebruik op andere apparaten het lokale IP-adres van de ontwikkellaptop in plaats van `localhost`.

## 8. Publiceren naar Cloudflare

```bash
npx wrangler login
npm run deploy
npx wrangler secret put HOST_PIN
```

Voer bij de laatste opdracht de gekozen host-pincode in wanneer Wrangler daarom vraagt. De hostpagina toont de inlogkaart zolang de juiste `HOST_PIN` niet is ingesteld of wanneer de ingevoerde pincode onjuist is.

De Cloudflare-configuratie staat in `wrangler.jsonc`:

- Worker: `worker/index.js`
- Statische bestanden: `public/`
- Durable Object-binding: `QUIZ_ROOM`
- Durable Object-klasse: `QuizRoom` met SQLite-opslag
- Versiemetadata: `CF_VERSION_METADATA`

## 9. Optionele Tuya / LSC Smart Connect-verlichting

De quiz werkt ook zonder slimme verlichting. Voor automatische rood-blauwe lichteffecten kan Tuya optioneel worden ingesteld met Cloudflare Worker Secrets:

```bash
npx wrangler secret put TUYA_CLIENT_ID
npx wrangler secret put TUYA_CLIENT_SECRET
npx wrangler secret put TUYA_DEVICE_ID
```

De code accepteert ook `TUYA_ACCESS_ID` en `TUYA_ACCESS_SECRET`. Voor Europa gebruikt de code standaard `https://openapi.tuyaeu.com`. Gebruik alleen de API-regio die bij het eigen Tuya-project hoort. Secrets horen niet in frontendbestanden of in Git.

## 10. Projectstructuur

```text
public/
  welkom.html       Welkomstscherm voor de televisie
  score.html        Live scorebord en beelden van speciale rondes
  host.html         Hostinterface
  host.js           Bediening en weergave van de spelstatus
  team-rood.html    Team Rood-scherm
  team-blauw.html   Team Blauw-scherm
  phone.js          Buzzer-, teken- en Flappy-logica voor teamschermen
  drawing.js        Tekenen en tekenen weergeven
  finale.js         Finale-timer en geluid
  app.css           Algemene vormgeving
  finale.css        Vormgeving van de finale
shared/
  questions.js      Alle onderwerpen, vragen, antwoorden en tekenopdrachten
worker/
  index.js          Worker, WebSocket-berichten, Durable Object en spelregels
  tuya.js           Optionele Tuya-lichtbediening
scripts/
  check-project.mjs Controle van quizinhoud en enkele technische configuraties
wrangler.jsonc     Cloudflare Worker- en Durable Object-configuratie
```

Controleer de vaste inhoud en enkele technische aannames met:

```bash
npm run check
```

## 11. Technische aandachtspunten

- Eén deployment gebruikt één gedeelde quizruimte. Dit project is bedoeld voor één quizavond en één spel tegelijk.
- De host is beveiligd met `HOST_PIN`.
- De teamroutes zijn niet met een pincode beveiligd. Deel de teamlinks alleen met de spelers.
- Per rol blijft maximaal één actieve WebSocket-verbinding bestaan. Een nieuwe verbinding voor dezelfde rol vervangt de vorige.
- Het hostscherm en de team-pagina's gebruiken WebSockets voor de live spelbediening. Het scorebord haalt de actuele status ongeveer iedere seconde op via `/api/score-state`.
- Muziekbestanden en pieptonen zijn niet opgenomen in deze repository. Die worden afgespeeld vanaf de aparte telefoon.
- De START SPEL-link in `public/welkom.html` verwijst rechtstreeks naar de huidige `/score`-URL. Pas die link aan wanneer het Cloudflare-domein verandert.

---

**Kerstquiz 2026 - De Lytse Wierren**  
**YOUR TEAM. YOUR BUZZER. ONE WINNER.**
