# Quizspel — Cloudflare Worker

Live quizspel voor Team Rood en Team Blauw, met hostscherm en telefoonbuzzers. De Worker is ingesteld met de naam `quiz`, zodat de standaard Worker-URL `quiz.<jouw-workers.dev-subdomein>.workers.dev` wordt.

## Deploy rechtstreeks vanuit GitHub

1. Upload de volledige inhoud van deze map naar een GitHub-repository (bestanden in de root van de repository, niet in een extra map).
2. Open Cloudflare Dashboard → **Workers & Pages** → **Create** → **Worker** → **Import from GitHub**.
3. Koppel GitHub en selecteer deze repository.
4. Stel bij de build/deploy-configuratie in:
   - Install command: `npm install`
   - Deploy command: `npx wrangler deploy`
   - Build command: leeg (geen frontend-build nodig)
5. Deploy.
6. In de Worker-instellingen → **Settings → Variables and Secrets**, voeg een secret toe:
   - Name: `HOST_PIN`
   - Value: kies je eigen host-pincode
7. Deploy opnieuw als Cloudflare dat vraagt.

Als je Workers.dev-subdomein `hessel` is, wordt de URL `https://quiz.hessel.workers.dev` (controleer of workers.dev voor je account is ingeschakeld).

## Routes

- `/host` — hostscherm
- `/team-rood` — buzzer Team Rood
- `/team-blauw` — buzzer Team Blauw
- `/api/health` — statuscheck

De realtime room gebruikt een Durable Object. De Durable Object-binding en migratie staan in `wrangler.jsonc`.
