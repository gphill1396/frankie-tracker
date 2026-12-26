# Pup Log

A shared tracker for Frankie and Foster that's faster than DogLog: one tap logs most things, and everything lands in a Google Sheet you can open and edit directly.

- **Site:** https://gphill1396.github.io/frankie-tracker/
- **Database:** the "Pup Log (database)" Google Sheet (tabs: Log, Daily Summary, Comments, Dogs, Types, Settings)

## How it works

```
phone (this site, GitHub Pages)  ──POST JSON──▶  Apps Script web app  ──▶  Google Sheet (+ Drive folder for photos)
```

The site is public, but it holds no data. Each phone stores the Apps Script URL and the shared PIN once (from a setup link), and every request is checked against the PIN on the Settings tab. Nobody signs in.

## One-time setup

1. **Add the API to the Sheet.** Open the Sheet, then Extensions > Apps Script. Replace the contents of `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs) and save.
2. **Approve it.** Pick `testSetup` in the function dropdown, press Run, and allow access. It asks for Sheets and Drive (Drive holds photos, in a folder named "Pup Log photos"). The log should list both dogs.
3. **Deploy it.** Deploy > New deployment > type **Web app**. Set Execute as: **Me**, Who has access: **Anyone**. Copy the URL ending in `/exec`.
4. **Turn on the site.** On GitHub: Settings > Pages > Deploy from a branch > `main` / `(root)` > Save.
5. **Connect your phone.** Open the site, paste the `/exec` URL and the PIN from the Settings tab, and pick your name.
6. **Connect Cass.** Pack tab > **Share setup link**. She taps it once and picks her name.
7. **Add it to the home screen** (Safari Share > Add to Home Screen). The app shows a reminder until you do.

If you change `Code.gs` later, use Deploy > Manage deployments > Edit > Version: New version. That keeps the same URL.

The site works with an older `Code.gs`, but only the current one stops two phones that save at the same moment from landing on the same row, so update it whenever this file changes.

## Using it

- **One-tap logging.** The Today screen has big buttons: Pee, Poop, Accident, Vomit, Meal, Water, Walk, and a Sleep/Woke up button that flips with the dog's state. A tap saves it. The pop-up that follows offers one-tap details (poop firmness 1–5, what the vomit looked like, how much of the meal she ate, walk length) plus **Add details** and **Undo**. With "Both" selected, it asks which dog (or both).
- **More buttons** (＋ or "More"): treats, play, training, nail trim, teeth, grooming, meds, weight, temperature, health hazard, notes, and **your own buttons** (name + emoji + section), saved on the Types tab.
- **Photos** on any entry and on each dog's profile. They're shrunk on the phone and saved to the Drive folder; anyone with a photo's exact link can view it.
- **Follow-ups.** Tap any entry to see it, its photo, and a thread of timestamped follow-ups ("not woozy walking"). Both phones see them; they're stored on the Comments tab.
- **Status cards.** Time since the last pee, poop and meal; asleep or awake; a potty-break countdown; how long since the last accident; when monthly meds are due.
- **Vet report.** One screen covering the last 24 hours, 48 hours, 72 hours or 7 days: counts, the average poop score, how much of each meal was eaten, and a timeline with notes and follow-ups. Share it as text or print it to PDF.
- **Insights.** Potty trips per day, time-of-day heatmap (including vomits), longest hold between pees, poop consistency trend, longest sleep stretch, active minutes and walks, how long after meals she usually goes, accident spots, and weight. Every chart has a Table view.
- **History.** Search entries and follow-ups, filter by type, and export to CSV (with photo links and follow-ups).

The potty timer uses the dog's potty interval if one is set. If not, it uses the puppy rule of thumb (age in months + 1 hours, capped at 8). With no birthday set, it defaults to 3 hours.

Asleep/awake: tapping Sleep marks the dog asleep. Tapping Woke up, or logging a meal, water, treat or activity, marks her awake. After a nap (not overnight), a pee or poop also counts as awake. Overnight potty trips don't, because she goes back to sleep.

Entries saved without signal wait on the phone and sync when you're back online. Photos need a connection. Phones refresh every 45 seconds and whenever the app is reopened.

## Editing in the Sheet

Rows on the Log, Comments, Dogs and Types tabs can be edited directly; the app shows the changes on its next refresh. Keep the header rows and the `id` columns as they are. Daily Summary updates on its own with counts per day and dog.

To change the PIN, edit `pin` on the Settings tab. Each phone will ask to reconnect, and you can send a fresh setup link from the Pack tab.

## Developing

The source is `src/App.tsx` (React + TypeScript) and `src/styles.css`. The build inlines everything into `index.html`:

```
npm install
npm run build
```

Commit the rebuilt `index.html`; GitHub Pages serves it as is. "Try it with sample data" on the setup screen runs the app on fake data stored only in your browser.

To show the app to someone, send them the site address with `#demo` on the end. It opens straight into the sample data, saves nothing to the Sheet, and leaves a phone that is already connected alone ("Leave demo" on the Pack tab goes back to the real app).
