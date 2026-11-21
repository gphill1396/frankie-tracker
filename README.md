# Pup Log

A shared tracker for Frankie and Foster. Log pees, poops (with a 1–5 consistency score), accidents, meals, water, treats, activity, sleep, meds and weight from your phone. Everything is saved to a Google Sheet, which you can open and edit directly.

- **Site:** https://gphill1396.github.io/frankie-tracker/
- **Database:** the "Pup Log (database)" Google Sheet (tabs: Log, Daily Summary, Dogs, Settings)

## How it works

```
phone (this site, GitHub Pages)  ──POST JSON──▶  Apps Script web app  ──▶  Google Sheet
```

The site is public, but it holds no data. Each phone stores the Apps Script URL and the shared PIN once (from a setup link), and every request is checked against the PIN on the Settings tab. Nobody signs in.

## One-time setup

1. **Add the API to the Sheet.** Open the Sheet, then Extensions > Apps Script. Replace the contents of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs) and save.
2. **Approve it.** Pick `testSetup` in the function dropdown, press Run, and allow access. The log should list both dogs.
3. **Deploy it.** Deploy > New deployment > type **Web app**. Set Execute as: **Me**, Who has access: **Anyone**. Copy the URL ending in `/exec`.
4. **Turn on the site.** On GitHub: Settings > Pages > Deploy from a branch > `main` / `(root)` > Save. It's live in a minute or two.
5. **Connect your phone.** Open the site, paste the `/exec` URL and the PIN from the Settings tab, and pick your name.
6. **Connect Cass.** Pack tab > **Share setup link**. She taps it once and picks her name.
7. **Add it to the home screen** (Safari Share > Add to Home Screen) so it opens like an app.

If you change `Code.gs` later, use Deploy > Manage deployments > Edit > Version: New version. That keeps the same URL.

## Using it

- **Today:** a card for each dog showing time since the last pee, poop, meal and water, a potty-break countdown, how long since the last accident, and when monthly meds are due. Pee and Water save in one tap (the pop-up has Edit and Undo); the other buttons open a short form.
- **+ button:** log anything, for one dog or both at once. You can backdate entries ("15m ago" or any time).
- **Insights:** potty trips per day, time-of-day heatmap, longest hold between pees, poop consistency trend, active minutes, how long after meals she usually goes, where accidents happen, and weight. Every chart has a Table view.
- **History:** search and filter every entry, edit or delete one, and export CSV.
- **Pack:** dog profiles (birthday, food, usual meal amount, potty interval, recurring meds such as `NexGard:30`), people, theme, sync status and the setup link.

The potty timer uses the dog's potty interval if one is set. If not, it uses the puppy rule of thumb (age in months + 1 hours, capped at 8). With no birthday set, it defaults to 3 hours.

Entries saved without signal wait on the phone and sync when you're back online. Phones refresh every 45 seconds and whenever the app is reopened.

## Editing in the Sheet

Rows on the Log tab can be edited directly; the app shows the changes on its next refresh. Keep the header row and the `id` column as they are. Daily Summary updates on its own with counts per day and dog.

To change the PIN, edit `pin` on the Settings tab. Each phone will ask to reconnect, and you can send a fresh setup link from the Pack tab.

## Developing

The source is `src/App.tsx` (React + TypeScript) and `src/styles.css`. The build inlines everything into `index.html`:

```
npm install
npm run build
```

Commit the rebuilt `index.html`; GitHub Pages serves it as is. "Try it with sample data" on the setup screen runs the app on fake data stored only in your browser.
