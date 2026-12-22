# GeoBenching

A map of benches, built from geolocated phone photos.

Live at **<https://geobenching.james-dunkerley.workers.dev>**.

- Design: `docs/superpowers/specs/2026-11-19-geobenching-design.md`
- Screen designs: `docs/mockups/`
- Stack: React Router on Cloudflare Workers, coss ui, D1, R2, Workers AI, MapLibre with OpenFreeMap tiles

## Local development

1. `npm install`
2. Create `.dev.vars` with `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `FAKE_MODERATION=1` (see `.dev.vars.example`)
3. `npm run db:local`
4. `npm run dev`

The Workers AI binding is remote-only, so `npm run dev` needs a Cloudflare login first: run `npx wrangler login` once.

## Tests

`npm test` runs the server modules inside the Workers runtime against local D1 and R2.

## Code checks

- `npm run check` runs Biome (formatting, lint rules, import order). `npm run check:fix` applies the safe fixes.
- `npm run secrets` scans the git history with [gitleaks](https://github.com/gitleaks/gitleaks), which must be installed first (`winget install Gitleaks.Gitleaks`).
- A pre-commit hook (`.githooks/pre-commit`) runs Biome on the staged files and gitleaks on the staged changes. `npm install` enables it; it refuses the commit if gitleaks is not installed.
- GitHub Actions (`.github/workflows/ci.yml`) runs Biome, the type check and gitleaks on every push to any branch.

## Deploy

Every push to `main` deploys automatically: once the checks and the secret scan pass, GitHub Actions applies any new D1 migrations and then deploys the Worker. It needs two repository secrets, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Migrations are applied before the new code goes live, so each one must work with the version already running (add columns and tables; do not rename or drop in the same release).

To deploy by hand: `npx wrangler d1 migrations apply geobenching --remote`, then `npm run deploy`.

## Before going live

Do not share the URL until all of these pass.

1. **Moderation trial, with negative controls.** Run `scripts/moderation-trial.mjs` over a folder of test photos (usage is at the top of the script). Include a photo that is not a bench, which must come back `isBench: false`, and a photo with a face, which must come back `hasPeopleOrPlates: true`, as well as real bench photos. Then upload the same negative controls through the deployed Worker and confirm both are held for review in `/admin` rather than published. If the model ignored the image it would still answer from the text alone, so a clean verdict for every photo means moderation is not working.
2. **Text check trial.** Run `scripts/text-moderation-trial.mjs`, which sends sample notes to the text check's prompt: memorial plaques and street names must pass, and insults, disguised swearing, home addresses and social media handles must be caught. Look at every line marked `WRONG`, and check that the times are well under the check's 10-second timeout: above it, every bench with a note would be held for review.
3. **CPU time.** Watch `npx wrangler tail` during the first real uploads and page loads for "exceeded CPU" errors.
4. **Content Security Policy.** Check the browser console for Content Security Policy errors on `/`, `/add`, `/me` and `/admin`, with the map loaded.

## Admin

Make a user an admin with:
`npx wrangler d1 execute geobenching --remote --command "UPDATE users SET role = 'admin' WHERE id = '<id>';"`
