# Quiz Night — Cloudflare Workers

Een live quizspel met drie schermen: één hostscherm en twee telefoons als buzzer. De realtime spelkamer draait in een Cloudflare Durable Object. Er is geen Node.js-server nodig die je zelf 24/7 aan moet laten staan.

## Wat zit erin?

- `/host` — hostscherm met 12 onderdelen, duelbesturing, tekenronde en beoordeling.
- `/score` — live scorebord met de tekeningen na afloop van elke tekenopdracht.
- `/team-rood` — tablet/telefoon voor Team Rood: buzzer of tekenveld.
- `/team-blauw` — tablet/telefoon voor Team Blauw: buzzer of tekenveld.
- 55 ingebouwde Nederlandstalige quizvragen (11 quizonderwerpen × 5 vragen).
- 1 tekenronde met 5 opdrachten; beide teams tekenen 40 seconden op hun tablet.
- Tekeningen verschijnen na afloop op `/score`; de host kiest op `/host` de winnaar per opdracht.
- Realtime WebSockets via een SQLite-backed Durable Object.
- Server bepaalt de eerste buzzer; de tweede druk wordt genegeerd.
- Goed antwoord: punt voor het drukkende team. Fout antwoord: punt voor het andere team.
- Buzzer resetten of een vraag overslaan zonder punten.
- Geluid via Web Audio API en trilsignaal op de telefoon die als eerste drukt.
- Hostscherm met QR-codes en directe links voor beide telefoons.

## 1. Benodigd

- Een Cloudflare-account.
- Node.js (LTS) en npm.
- Wrangler CLI (wordt via dit project geïnstalleerd).

## 2. Installeren

Open een terminal in de projectmap:

```bash
npm install
npx wrangler login
```

## 3. Lokale test

Maak een `.dev.vars`-bestand door `.dev.vars.example` te kopiëren en kies een eigen host-pincode:

```text
HOST_PIN=een-eigen-geheime-pincode
```

Start daarna de ontwikkelserver:

```bash
npm run dev
```

Open het hostscherm op `http://localhost:8787/host`.

**Testen met telefoons op hetzelfde wifi-netwerk:** start Wrangler bereikbaar op je lokale netwerk (bijvoorbeeld met `npx wrangler dev --ip 0.0.0.0`) en open op de laptop én telefoons het adres met het lokale IP-adres van de laptop, bijvoorbeeld `http://192.168.1.25:8787/host`. Gebruik niet `localhost` op de telefoons: dat verwijst naar de telefoon zelf. Je firewall moet lokale verbindingen toestaan.

## 4. Publiceren naar Cloudflare

Log eerst in bij Wrangler als dat nog niet is gebeurd:

```bash
npx wrangler login
```

Publiceer de Worker met de ingebouwde statische bestanden:

```bash
npm run deploy
```

Stel daarna de geheime host-pincode in als Cloudflare Secret:

```bash
npx wrangler secret put HOST_PIN
```

Typ bij de prompt een eigen pincode. Gebruik geen voorbeeldpincode en deel deze niet met spelers. Wrangler publiceert de secret als Worker-instelling. Open daarna de `workers.dev`-URL uit de deploy-uitvoer en ga naar `/host`.

De telefoons kunnen daarna via de QR-codes op het hostscherm verbinden. De host en telefoons mogen op verschillende netwerken zitten, zolang ze internet hebben.

## 5. Eigen domein

Koppel in Cloudflare bij **Workers & Pages → quizspel-live → Settings → Domains & Routes** een eigen domein of subdomein. De routes blijven `/host`, `/team-rood` en `/team-blauw`.

## Spelregels in deze build

1. De host kiest één nog niet gespeeld onderwerp. De vragen blijven verborgen.
2. Bij een quizonderwerp start de host een duel; de eerste vraag verschijnt en beide buzzers worden actief.
3. Zodra een telefoon als eerste drukt, vergrendelt de server beide buzzers. De host kan het antwoord tonen en kiest Goed, Fout, Buzzer resetten of overslaan.
4. Na vijf vragen wordt het quizonderwerp automatisch gemarkeerd als gespeeld.
5. Bij de tekenronde krijgen beide teams dezelfde opdracht en 40 seconden om op hun tablet te tekenen.
6. Na de timer verschijnen de tekeningen op `/score`. De host kiest op `/host` Team Rood, Team Blauw of gelijkspel; een team krijgt bij winst één punt.
7. Na vijf tekenopdrachten is de tekenronde afgerond. Na alle twaalf onderdelen verschijnt de eindstand.

## Technische keuzes

- **Cloudflare Workers Static Assets:** serveert HTML, CSS en JavaScript vanuit dezelfde Worker-deployment.
- **Durable Objects:** één centrale `QuizRoom` beheert de spelstatus en de WebSocket-verbindingen.
- **SQLite-backed Durable Object:** nieuwe Durable Object-namespace met SQLite-opslag.
- **WebSocket Hibernation API:** laat de Durable Object slapen wanneer er geen berichten zijn, zonder actieve telefoons los te koppelen.
- **Host-authenticatie:** het hostscherm vereist de `HOST_PIN` secret.

## Belangrijk

Deze eerste versie gebruikt één gedeelde quizruimte per deployment. Dat is bedoeld voor één quizavond / één spel tegelijk. Iedereen die de teamlink kent, kan op de bijbehorende teamplek verbinden; een nieuwe verbinding voor dezelfde teamrol vervangt de vorige. Deel de teamlinks dus alleen met de spelers.

De QR-afbeeldingen worden door een externe QR-service gerenderd. De QR-code bevat alleen de teamlink van je eigen site; je kunt de links ook rechtstreeks openen.

## 6. Tuya / LSC Smart Connect-verlichting (optioneel)

De hostpagina heeft nu een blok **Lichtbediening** met de standen **Normaal** en **Uit**. Als Tuya is ingesteld, reageert de lamp automatisch op de quiz: de eerste buzzer pulseert de teamkleur tussen volle helderheid en 20%, Goed laat de kleur van het scorende team branden en Fout de kleur van het andere team. Na de korte puntbevestiging keert de verlichting terug naar de gekozen Normaal/Uit-stand.

### Benodigd uit Tuya Developer Platform

- Cloud Project met de Smart Home-methode en de juiste API-toegang.
- Client ID en Client Secret van het project.
- Het apparaat-ID van de LSC-lamp.
- Een gekoppeld Tuya Smart-app-account en de lamp die in dat project zichtbaar is.

### Cloudflare Worker Secrets instellen

De Worker accepteert de namen `TUYA_ACCESS_ID` en `TUYA_ACCESS_SECRET` (zoals in Tuya) én de equivalente namen `TUYA_CLIENT_ID` en `TUYA_CLIENT_SECRET`. Stel de secrets in met de namen die je al gebruikt, of gebruik onderstaande opdrachten. Plak de waarden alleen in de Wrangler-prompt; zet ze niet in frontendbestanden of in GitHub-code:

```bash
npx wrangler secret put TUYA_CLIENT_ID
npx wrangler secret put TUYA_CLIENT_SECRET
npx wrangler secret put TUYA_DEVICE_ID
```

Voor Europa gebruikt de code standaard `https://openapi.tuyaeu.com`. Als jouw Tuya-project een andere regio gebruikt, stel dan ook `TUYA_ENDPOINT` in op de officiële API-host die bij jouw project hoort.

### Apparaatcommando's

De code gebruikt `switch_led`, `work_mode` en `colour_data_v2`. De kleur wordt als JSON met `h`, `s` en `v` verstuurd, zoals het standaardinstructieset van de LSC Smart GLS A60 verwacht. Als jouw apparaat andere standaardcodes toont, controleer dan in Tuya Developer Platform bij de functies van het apparaat welke codes en waarden het ondersteunt. De optionele Worker Secrets `TUYA_POWER_CODE`, `TUYA_MODE_CODE` en `TUYA_COLOR_CODE` kunnen de codes overschrijven.

De normale stand start de door de Tuya-app aangemaakte rood-blauwe `scene_data_v2`-scène. De lamp speelt het kleurverloop zelf af; er zijn geen terugkerende cloudverzoeken nodig. Als er geen vraag actief is, start de Worker deze scène automatisch zolang de lichtstand op **Normaal** staat. Bij de buzzer blijft de lamp aan en pulseert de teamkleur tussen volle helderheid en 20%. De verlichting draait server-side in de Durable Object; er zijn geen Tuya-sleutels in de browser. Zonder ingestelde Tuya-gegevens blijft het quizspel gewoon werken.

De hostfooter toont de Cloudflare Worker-versie-ID, zodat je na een deployment kunt controleren welke build actief is.
