# Health: health.vedsen.com

A private phone app for logging health data and seeing early signals and trends. Install it to the home screen.

| Screen | What it does |
|---|---|
| **Now** | Early signals, then seven wellbeing areas, each with a status |
| **Log** | Blood pressure on any day; weigh-in, the week's numbers and how the week felt on Sundays |
| **Trends** | Weight against the 2027 path, blood pressure, heart rate, sleep, fitness and habits |
| **Results** | Blood results with the lab's own range |
| **Checks** | Screenings, tests and reviews, with dates |

## How it's built

- **Notion holds all the data** (Fitness 2027, Health markers, Health checks). Cloudflare stores none of it. The Claude dashboard reads the same tables.
- `src/worker.js`: Cloudflare Access check, then a small API. `src/notion.js`: Notion client. `src/access.js`: same login check as Expenses.
- `public/`: the app, no build step. `logic.js` holds the signal rules, the same ones as the Claude dashboard. Change both together.
- With no signal, entries wait on the phone (in the browser's local storage) and sync later. Downloaded health data is never stored on the phone.
- When you change anything in `public/`, bump `VERSION` in `public/sw.js` so phones pick it up.

Tests: `npm test`. Setup: [SETUP.md](SETUP.md).
