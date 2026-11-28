# The Ujenzibora build ("Kenya mode")

This fork (`sacrinos/opentakeoff`) is OpenTakeoff with one extra build for
Ujenzibora's quantity surveyors. The default build is unchanged. The Kenya
build is the same measuring canvas, hosted beside the Ujenzibora app at
`/takeoff/`, working in metric units, with its data in Ujenzibora's Supabase
project.

## Upstream pin

This fork is pinned to upstream `Kentucky-ai/opentakeoff` commit
**`38499b2`** (24 Nov 2026). Upstream retires this version on 1 December 2026
and replaces it with an app that needs a kentucky-ai.com login. This fork does
not follow upstream after the pin. Security patches and fixes are ours.

## Licence

AGPL-3.0-only, with the added term in `NOTICE`. What that means here:

- The Kenya build shows "Built on OpenTakeoff, an open project by Kentucky AI
  (https://opentakeoff.kentucky-ai.com)" on its opening screens and in the
  Kenya panel, with a link to this repository's source (`src/kenya/legal.jsx`).
  The upstream licence line on the plan-set home screen is kept.
- `NOTICE`, `LICENSE` and `THIRD-PARTY-NOTICES.md` are unchanged.
- No Ujenzibora or PoDCity code is in this repository, and none of this code is
  in theirs. The two programs exchange data through the database and files.

## Build

```bash
cd web
npm ci
VITE_SUPABASE_URL=<the Ujenzibora project URL> VITE_SUPABASE_ANON_KEY=<its public anon key> npm run build:kenya
```

The output is `web/dist-kenya/`, to be served at `/takeoff/`. Both values are
public and come from the host's build environment. Neither is in this
repository. `npm run build:kenya` fails if the output breaks any rule below.

`web/dist-kenya/_headers` holds the response headers for `/takeoff/*`. The host
must apply them (on Netlify, by adding the block to the publish directory's
`_headers`).

## What the Kenya build changes

| Area | Kenya build | Where |
|---|---|---|
| Units | Metric only. No switch to feet. Totals in No., m, m², m³. | `src/kenya/flag.js`, `metric.ts` |
| Precision | Quantities are computed in metres from each shape's geometry and rounded once, to four places. The stored SF and LF figures are not read. | `src/kenya/metric.ts` |
| Volume | A layer can measure volume: traced area × depth, or run × width × depth. | `metric.ts` |
| Wall openings | Entered per wall layer. Over 0.5 m² each is deducted; 0.5 m² or less is shown and not deducted. The rule is from PoDCity's code and is not yet confirmed against the SMM, and each line says so. | `metric.ts` |
| Storage | Plans and saved versions in private Supabase buckets. A save is an immutable version. | `src/kenya/supabaseStore.js` |
| Report | The flooring report is replaced by the Kenya panel: layers, BoQ mapping, save, review, apply, issue. | `src/kenya/KenyaReportPanel.jsx` |
| Sign-in | Reads the Ujenzibora session this origin already holds. Read only: no refresh, no write. | `src/kenya/session.ts` |
| Removed | AI settings and agent chat, Contribute, Google and Microsoft sign-in and sync, on-device OCR and voice, pricing and the bid proposal, the analytics beacon, web fonts. | `kenya/vitePlugin.mjs` |

Changes to upstream files are small and inert in the default build: a build
mode in `vite.config.js`, flag guards and four bridge calls in
`TakeoffCanvas.jsx`, two optional buttons in `PremiumChrome.jsx`, an optional
`coverNotes` list and a base-relative font path in `markedset.js`.

## Rules the build is checked against (`kenya/checkBuild.mjs`)

- No file contains the AI key's storage name, the Contribute endpoint, a Google
  or Microsoft sign-in host, the analytics beacon, or a model runtime.
- `connect-src` is this origin and exactly one https host.
- `frame-ancestors` is `'none'`. The canvas opens in its own tab.
- `script-src` allows no remote origin and no `eval`.

## Tests

```bash
cd web
npm test                      # includes test/kenyaMetric.test.ts and test/kenyaGuard.test.ts
npm run build:kenya           # build, then the output check
node kenya/smoke/run.mjs      # browser walk-through against a mocked Supabase (needs Playwright's Chromium)
```

## Known limits

- **The session is read only.** If the Ujenzibora tab is closed and the token
  runs out (about an hour), saving asks the QS to sign in to Ujenzibora again.
  Work is kept in the browser meanwhile.
- **Scanned sheets have no text layer**, so the 1:100 note is not read off
  them. Calibrate on a known dimension.
- **Upstream wording remains in places**: condition settings still say "Waste"
  and "Price with", and trade names are US ones. Nothing there prices anything
  in this build.
- **English only.**
- Section names are shown as numbers in the Kenya panel. The names live in
  Ujenzibora and are not copied here.
