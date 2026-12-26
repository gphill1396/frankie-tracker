import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

/* =====================================================================
   Pup Log — a shared tracker for Frankie & Foster.
   Data lives in a Google Sheet; a small Apps Script web app is the API.
   ===================================================================== */

// ---------- types ----------
type EntryType = 'pee' | 'poop' | 'accident' | 'vomit' | 'meal' | 'water' | 'treat' | 'activity' | 'sleep' | 'wake'
  | 'care' | 'meds' | 'weight' | 'temp' | 'hazard' | 'note' | 'custom';
interface Entry {
  id: string; timestamp: string; dog: string; type: EntryType;
  detail: string; consistency: number | ''; location: string; amount: string; level: string;
  duration_min: number | ''; flags: string; notes: string; logged_by: string; photo: string;
  created_at?: string; updated_at?: string; _pending?: boolean;
}
interface Dog {
  name: string; birthday: string; breed: string; sex: string; color: string; weight_lbs: string; food: string;
  meal_amount: string; meals_per_day: string; potty_interval_min: string; meds: string; vet: string; notes: string; photo: string;
}
interface Comment { id: string; entry_id: string; timestamp: string; author: string; text: string; _pending?: boolean; }
interface CustomType { label: string; emoji: string; category: string; }
interface Data { dogs: Dog[]; people: string[]; entries: Entry[]; comments: Comment[]; types: CustomType[]; sheetUrl: string; }
type Op = { oid?: string } & (
  | { kind: 'add'; entries: Entry[] } | { kind: 'update'; entry: Entry; fields?: string[] } | { kind: 'delete'; id: string }
  | { kind: 'comment'; comment: Comment } | { kind: 'uncomment'; id: string });
interface Config { url: string; pin: string; demo?: boolean; }

// ---------- catalog ----------
const TYPE_INFO: Record<EntryType, { label: string; icon: string }> = {
  pee: { label: 'Pee', icon: '💧' }, poop: { label: 'Poop', icon: '💩' }, accident: { label: 'Accident', icon: '⚠️' },
  vomit: { label: 'Vomit', icon: '🤮' }, meal: { label: 'Meal', icon: '🥣' }, water: { label: 'Water', icon: '🚰' },
  treat: { label: 'Treat', icon: '🦴' }, activity: { label: 'Activity', icon: '🎾' }, sleep: { label: 'Sleep', icon: '😴' },
  wake: { label: 'Woke up', icon: '☀️' }, care: { label: 'Care', icon: '✂️' }, meds: { label: 'Meds', icon: '💊' },
  weight: { label: 'Weight', icon: '⚖️' }, temp: { label: 'Temperature', icon: '🌡️' }, hazard: { label: 'Health hazard', icon: '🚩' },
  note: { label: 'Note', icon: '📝' }, custom: { label: 'Custom', icon: '⭐' },
};
const ALL_TYPES = Object.keys(TYPE_INFO) as EntryType[];

type ChipKey = 'where' | 'consistency' | 'what' | 'vomit' | 'ate' | 'minutes' | 'energy' | 'sleepKind';
interface Button { key: string; label: string; icon: string; preset: Partial<Entry>; instant: boolean; chips?: ChipKey; category: string; }
const CATEGORIES = ['Potty', 'Food', 'Rest & play', 'Care', 'Health'];
const BUTTONS: Button[] = [
  { key: 'pee', label: 'Pee', icon: '💧', preset: { type: 'pee' }, instant: true, chips: 'where', category: 'Potty' },
  { key: 'poop', label: 'Poop', icon: '💩', preset: { type: 'poop' }, instant: true, chips: 'consistency', category: 'Potty' },
  { key: 'accident', label: 'Accident', icon: '⚠️', preset: { type: 'accident', detail: 'Pee' }, instant: true, chips: 'what', category: 'Potty' },
  { key: 'vomit', label: 'Vomit', icon: '🤮', preset: { type: 'vomit' }, instant: true, chips: 'vomit', category: 'Potty' },
  { key: 'meal', label: 'Meal', icon: '🥣', preset: { type: 'meal' }, instant: true, chips: 'ate', category: 'Food' },
  { key: 'water', label: 'Water', icon: '🚰', preset: { type: 'water' }, instant: true, category: 'Food' },
  { key: 'treat', label: 'Treat', icon: '🦴', preset: { type: 'treat' }, instant: true, category: 'Food' },
  { key: 'walk', label: 'Walk', icon: '🦮', preset: { type: 'activity', detail: 'Walk' }, instant: true, chips: 'minutes', category: 'Rest & play' },
  { key: 'play', label: 'Play', icon: '🎾', preset: { type: 'activity', detail: 'Play' }, instant: true, chips: 'energy', category: 'Rest & play' },
  { key: 'training', label: 'Training', icon: '🎓', preset: { type: 'activity', detail: 'Training' }, instant: true, chips: 'minutes', category: 'Rest & play' },
  { key: 'sleep', label: 'Sleep', icon: '😴', preset: { type: 'sleep' }, instant: true, chips: 'sleepKind', category: 'Rest & play' },
  { key: 'wake', label: 'Woke up', icon: '☀️', preset: { type: 'wake' }, instant: true, category: 'Rest & play' },
  { key: 'nails', label: 'Nail trim', icon: '✂️', preset: { type: 'care', detail: 'Nail trim' }, instant: true, category: 'Care' },
  { key: 'teeth', label: 'Teeth', icon: '🪥', preset: { type: 'care', detail: 'Teeth brushing' }, instant: true, category: 'Care' },
  { key: 'groom', label: 'Grooming', icon: '🛁', preset: { type: 'care', detail: 'Grooming' }, instant: true, category: 'Care' },
  { key: 'meds', label: 'Meds', icon: '💊', preset: { type: 'meds' }, instant: false, category: 'Health' },
  { key: 'weight', label: 'Weight', icon: '⚖️', preset: { type: 'weight' }, instant: false, category: 'Health' },
  { key: 'temp', label: 'Temp', icon: '🌡️', preset: { type: 'temp' }, instant: false, category: 'Health' },
  { key: 'hazard', label: 'Hazard', icon: '🚩', preset: { type: 'hazard' }, instant: false, category: 'Health' },
  { key: 'note', label: 'Note', icon: '📝', preset: { type: 'note' }, instant: false, category: 'Health' },
];
const QUICK_KEYS = ['pee', 'poop', 'accident', 'vomit', 'meal', 'water', 'walk', 'sleepwake'];

const CONSISTENCY = [
  { v: 1, label: 'Hard', hint: 'Dry pellets' },
  { v: 2, label: 'Firm', hint: 'Ideal' },
  { v: 3, label: 'Soft', hint: 'Formed, soft' },
  { v: 4, label: 'Mushy', hint: 'Pudding, piles' },
  { v: 5, label: 'Watery', hint: 'Diarrhea' },
];
const POOP_FLAGS = ['Mucus', 'Blood', 'Worms/specks', 'Straining', 'Odd color'];
const OUTSIDE_SPOTS = ['Yard', 'Walk', 'Pad', 'Other'];
const ROOMS = ['Living room', 'Kitchen', 'Bedroom', 'Basement', 'Crate', 'Hallway', 'Bathroom', 'Other'];
const ACCIDENT_FLAGS = ['Caught in the act', 'Marking', 'Right after waking', 'Excited/greeting'];
const VOMIT_KINDS = ['Food', 'Liquid', 'Foam', 'Mucus', 'Bile', 'Grass'];
const VOMIT_FLAGS = ['Blood', 'Object/toy', 'Lethargic after', 'Ate it again'];
const ATE = ['All', 'Most', 'Half', 'Little', 'None'];
const WATER = ['Sips', 'Drink', 'Big drink'];
const ACTIVITIES = ['Walk', 'Play', 'Training', 'Yard time', 'Park', 'Zoomies'];
const CARE = ['Nail trim', 'Teeth brushing', 'Grooming', 'Bath', 'Ear cleaning', 'Vet visit'];
const ENERGY = ['Low', 'Medium', 'High', 'Wild'];
const SLEEPS = ['Nap', 'Night'];
const DURATIONS = [5, 10, 15, 20, 30, 45, 60];

const SERIES = { pee: 'var(--s1)', poop: 'var(--s2)', accident: 'var(--s3)' };

// ---------- small utils ----------
const uid = () => (crypto as any).randomUUID ? (crypto as any).randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date | string) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const fromDayKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k: string, n: number) => { const d = fromDayKey(k); d.setDate(d.getDate() + n); return dayKey(d); };
const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = (k: string) => {
  const today = dayKey(new Date());
  if (k === today) return 'Today';
  if (k === addDays(today, -1)) return 'Yesterday';
  return fromDayKey(k).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};
const fmtDur = (ms: number) => {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return r ? `${h}h ${r}m` : `${h}h`;
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
};
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const median = (xs: number[]) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const flagList = (f: string) => f ? f.split('|').filter(Boolean) : [];
const ts = (e: { timestamp: string }) => new Date(e.timestamp).getTime();
const lsGet = (k: string) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
const lsSet = (k: string, v: any): boolean => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; /* storage full or blocked */ } };
/** Saves the offline copy. When the phone's storage is full, keeps the newest entries instead of failing. */
function saveCache(k: string, d: Data) {
  if (lsSet(k, d)) return;
  const entries = [...d.entries].sort((a, b) => ts(b) - ts(a)).slice(0, 1500);
  const keep = new Set(entries.map(e => e.id));
  if (!lsSet(k, { ...d, entries, comments: d.comments.filter(c => keep.has(c.entry_id)) })) { try { localStorage.removeItem(k); } catch { /* blocked */ } }
}
/** Applies this phone's change to a short list without undoing the other phone's (same rule as mergeList_ in Code.gs). */
function mergeList<T>(current: T[], base: T[], next: T[], keyOf: (x: T) => string): T[] {
  const has = (l: T[], x: T) => l.some(y => keyOf(y) === keyOf(x));
  return [...next.filter(x => !has(base, x) || has(current, x)), ...current.filter(x => !has(base, x) && !has(next, x))];
}
const changedKeys = (a: any, b: any) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .filter(k => !['id', '_pending', 'created_at', 'updated_at'].includes(k) && (a[k] ?? '') !== (b[k] ?? ''));
/** Share sheet if available, else clipboard, else a prompt to copy from (plain-http pages have neither API). */
async function shareOrCopy(title: string, text: string, url?: string): Promise<'shared' | 'copied' | 'shown'> {
  const nav = navigator as any;
  if (nav.share) { try { await nav.share(url ? { title, text, url } : { title, text }); return 'shared'; } catch (e: any) { if (e?.name === 'AbortError') return 'shared'; } }
  const body = url || text;
  if (window.isSecureContext && nav.clipboard) { try { await nav.clipboard.writeText(body); return 'copied'; } catch { /* fall through */ } }
  try { window.prompt('Copy this:', body); } catch { /* ignore */ }
  return 'shown';
}
const photoSrc = (p: string) => p.startsWith('data:') ? p : `https://drive.google.com/thumbnail?id=${encodeURIComponent(p)}&sz=w1200`;

const isPeeEvent = (e: Entry) => e.type === 'pee' || (e.type === 'accident' && (e.detail === 'Pee' || e.detail === 'Both'));
const isPoopEvent = (e: Entry) => e.type === 'poop' || (e.type === 'accident' && (e.detail === 'Poop' || e.detail === 'Both'));
const isWalk = (e: Entry) => e.type === 'activity' && e.detail === 'Walk';

function blankEntry(p: Partial<Entry>): Entry {
  return {
    id: uid(), timestamp: new Date().toISOString(), dog: '', type: 'note', detail: '', consistency: '', location: '',
    amount: '', level: '', duration_min: '', flags: '', notes: '', logged_by: '', photo: '', ...p,
  };
}

function mealName(d: Date) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 10.5) return 'Breakfast';
  if (h < 14.5) return 'Lunch';
  if (h < 20) return 'Dinner';
  return 'Snack';
}

function entryIcon(e: Entry, types: CustomType[]) {
  if (e.type === 'custom') return types.find(t => t.label === e.detail)?.emoji || '⭐';
  if (e.type === 'activity') return e.detail === 'Walk' ? '🦮' : e.detail === 'Training' ? '🎓' : '🎾';
  if (e.type === 'care') return BUTTONS.find(b => b.preset.type === 'care' && b.preset.detail === e.detail)?.icon || '✂️';
  return TYPE_INFO[e.type]?.icon || '•';
}

function describe(e: Entry): string {
  const bits: string[] = [];
  const cons = CONSISTENCY.find(c => c.v === e.consistency);
  switch (e.type) {
    case 'pee': bits.push('Pee'); if (e.location) bits.push(e.location); break;
    case 'poop': bits.push('Poop'); if (cons) bits.push(`${cons.v} ${cons.label}`); if (e.location) bits.push(e.location); break;
    case 'accident': bits.push(`Accident: ${(e.detail || 'pee').toLowerCase()}`); if (e.location) bits.push(e.location); if (cons) bits.push(cons.label); break;
    case 'vomit': bits.push('Vomit'); if (e.detail) bits.push(e.detail.toLowerCase()); if (e.location) bits.push(e.location.toLowerCase()); break;
    case 'meal': bits.push(e.detail || 'Meal'); if (e.level) bits.push(`ate ${e.level.toLowerCase()}`); if (e.amount) bits.push(e.amount); break;
    case 'water': bits.push('Water'); if (e.level) bits.push(e.level.toLowerCase()); break;
    case 'treat': bits.push(e.detail ? `Treat: ${e.detail}` : 'Treat'); if (e.amount) bits.push(e.amount); break;
    case 'activity': bits.push(e.detail || 'Activity'); if (e.duration_min !== '') bits.push(`${e.duration_min} min`); if (e.level) bits.push(`${e.level.toLowerCase()} energy`); break;
    case 'sleep': bits.push(e.detail === 'Night' ? 'Down for the night' : e.detail === 'Nap' ? 'Nap' : 'Asleep'); if (e.duration_min !== '') bits.push(fmtDur(Number(e.duration_min) * 60000)); break;
    case 'wake': bits.push('Woke up'); break;
    case 'care': bits.push(e.detail || 'Care'); break;
    case 'meds': bits.push(e.detail || 'Meds'); if (e.amount) bits.push(e.amount); break;
    case 'weight': bits.push(e.amount ? `${e.amount} lb` : 'Weight'); break;
    case 'temp': bits.push(e.amount ? `${e.amount}°F` : 'Temperature'); break;
    case 'hazard': bits.push(e.detail ? `Hazard: ${e.detail}` : 'Health hazard'); break;
    case 'note': bits.push('Note'); break;
    case 'custom': bits.push(e.detail || 'Custom'); break;
  }
  return bits.join(' · ');
}

function needsAttention(e: Entry) {
  const flags = flagList(e.flags);
  return e.type === 'accident' || e.type === 'vomit' || e.type === 'hazard' || Number(e.consistency) >= 4 ||
    flags.some(f => ['Blood', 'Worms/specks', 'Mucus', 'Lethargic after', 'Object/toy'].includes(f)) ||
    (e.type === 'temp' && Number(e.amount) > 0 && (Number(e.amount) >= 103 || Number(e.amount) < 99));
}

// ---------- dog helpers ----------
function ageMonths(dog: Dog): number | null {
  if (!dog.birthday) return null;
  const b = new Date(dog.birthday + 'T00:00:00');
  if (isNaN(b.getTime())) return null;
  return (Date.now() - b.getTime()) / (30.44 * 86400000);
}
function ageLabel(dog: Dog) {
  const m = ageMonths(dog);
  if (m == null) return '';
  if (m < 4) return `${Math.floor(m * 4.345)} weeks old`;
  if (m < 24) return `${Math.floor(m)} months old`;
  return `${Math.floor(m / 12)} years old`;
}
function pottyIntervalMin(dog: Dog): { min: number; source: string } {
  const set = Number(dog.potty_interval_min);
  if (set > 0) return { min: set, source: 'set in profile' };
  const m = ageMonths(dog);
  if (m != null) return { min: Math.min(8, Math.max(1, Math.floor(m) + 1)) * 60, source: 'age in months + 1 hours' };
  return { min: 180, source: 'default; add a birthday or interval for a better estimate' };
}
function parseMeds(dog: Dog): { name: string; every: number }[] {
  return (dog.meds || '').split(/[;,]/).map(s => s.trim()).filter(Boolean).map(s => {
    const [name, every] = s.split(':');
    return { name: name.trim(), every: Number(every) || 30 };
  });
}
const dogColor = (dog?: Dog) => dog?.color || 'var(--accent)';

/** Sleep stretches from sleep → wake pairs (and sleep entries with a duration). */
function sleepStretches(entries: Entry[]) {
  const asc = entries.filter(e => e.type === 'sleep' || e.type === 'wake').sort((a, b) => ts(a) - ts(b));
  const out: { start: number; end: number; kind: string }[] = [];
  for (let i = 0; i < asc.length; i++) {
    const e = asc[i];
    if (e.type !== 'sleep') continue;
    if (e.duration_min !== '') { out.push({ start: ts(e), end: ts(e) + Number(e.duration_min) * 60000, kind: e.detail }); continue; }
    const next = asc[i + 1];
    if (next && next.type === 'wake' && ts(next) - ts(e) < 16 * 3600000) out.push({ start: ts(e), end: ts(next), kind: e.detail });
  }
  return out;
}
function sleepState(entries: Entry[]): { asleep: boolean; since: number } | null {
  const now = Date.now();
  const last = entries.find(e => (e.type === 'sleep' || e.type === 'wake') && ts(e) <= now + 60000);
  if (!last) return null;
  const asleep = last.type === 'sleep' && (last.duration_min === '' || ts(last) + Number(last.duration_min) * 60000 > now);
  if (!asleep) return { asleep, since: ts(last) };
  // Anything logged after a nap means she's up, even if nobody tapped "Woke up".
  // Overnight, potty trips don't count (she goes back to sleep), but food or play does.
  const awake: EntryType[] = last.detail === 'Night' ? ['meal', 'water', 'treat', 'activity'] : ['pee', 'poop', 'accident', 'vomit', 'meal', 'water', 'treat', 'activity'];
  const after = entries.filter(e => ts(e) > ts(last) && ts(e) <= now + 60000 && awake.includes(e.type));
  if (after.length) return { asleep: false, since: Math.min(...after.map(ts)) };
  return { asleep: true, since: ts(last) };
}

// ---------- images ----------
async function compressImage(file: File, max = 1280, quality = 0.8): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- backends ----------
interface Backend { call(action: string, payload?: any): Promise<any>; }
class ApiError extends Error { code: string; constructor(code: string) { super(code); this.code = code; } }

class RemoteBackend implements Backend {
  constructor(private url: string, private pin: string) {}
  async call(action: string, payload: any = {}) {
    let res: Response, json: any;
    // Without a limit, one stalled request would hold up every later save until the app is reopened.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 60000);
    try {
      try {
        res = await fetch(this.url, { method: 'POST', body: JSON.stringify({ action, pin: this.pin, ...payload }), redirect: 'follow', signal: stop.signal });
      } catch {
        throw new ApiError('offline');
      }
      try { json = await res.json(); } catch { throw new ApiError('bad_response'); }
    } finally { clearTimeout(timer); }
    if (!json.ok) throw new ApiError(json.error || 'error');
    return json;
  }
}

const DEMO_KEY = 'pup.demo.v3';
// A demo link looks like  ...#demo  It opens sample data for this visit only and never touches
// this phone's saved connection, so it is safe to open on a phone that is already set up.
const isDemoLink = () => /^#demo\b/.test(location.hash);
// Sample data uses made-up names: demo links are shared with people outside the household.
function seedDemo(): Data {
  const blankDog = { breed: '', sex: '', weight_lbs: '', food: '', meal_amount: '', meals_per_day: '', potty_interval_min: '', meds: '', vet: '', notes: '', photo: '' };
  const dogs: Dog[] = [
    { ...blankDog, name: 'Biscuit', birthday: dayKey(new Date(Date.now() - 80 * 86400000)), breed: 'Mix', sex: 'Female', color: '#c2652a', weight_lbs: '9', food: 'Puppy kibble + wet', meal_amount: '1/4 cup', meals_per_day: '3', meds: 'NexGard:30' },
    { ...blankDog, name: 'Maple', birthday: '', color: '#3a6fb0', food: 'Adult kibble', meal_amount: '1 cup', meals_per_day: '2', potty_interval_min: '300', meds: 'Heartgard Plus:30' },
  ];
  const entries: Entry[] = [];
  const comments: Comment[] = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const today = dayKey(new Date());
  for (let i = 13; i >= 0; i--) {
    const k = addDays(today, -i);
    const base = fromDayKey(k).getTime();
    const at = (h: number) => new Date(base + h * 3600000 + Math.floor(rnd() * 20) * 60000);
    const push = (p: Partial<Entry>, d: Date) => { if (d.getTime() < Date.now()) { const e = blankEntry({ ...p, timestamp: d.toISOString(), logged_by: rnd() > 0.5 ? 'Sam' : 'Alex' }); entries.push(e); return e; } return null; };
    push({ dog: 'Biscuit', type: 'wake' }, at(6.3));
    [6.5, 9, 11.5, 14, 16.5, 19, 21.5, 23].forEach(h => push({ dog: 'Biscuit', type: 'pee', location: rnd() > 0.2 ? 'Yard' : 'Walk' }, at(h)));
    [7, 12, 18].forEach(h => push({ dog: 'Biscuit', type: 'meal', detail: mealName(at(h)), level: rnd() > 0.2 ? 'All' : 'Most', amount: '1/4 cup' }, at(h)));
    [7.6, 12.7, 18.5].forEach(h => push({ dog: 'Biscuit', type: 'poop', consistency: i === 4 ? 4 : rnd() > 0.75 ? 3 : 2, location: 'Yard', flags: i === 4 ? 'Mucus' : '' }, at(h)));
    if (rnd() > 0.45 + i * -0.01) push({ dog: 'Biscuit', type: 'accident', detail: rnd() > 0.8 ? 'Poop' : 'Pee', location: ROOMS[Math.floor(rnd() * 3)] }, at(10 + rnd() * 8));
    push({ dog: 'Biscuit', type: 'activity', detail: 'Play', duration_min: 15, level: ENERGY[1 + Math.floor(rnd() * 3)] }, at(15));
    push({ dog: 'Biscuit', type: 'sleep', detail: 'Nap' }, at(13));
    push({ dog: 'Biscuit', type: 'wake' }, at(14.4));
    push({ dog: 'Biscuit', type: 'water', level: 'Drink' }, at(12.2));
    push({ dog: 'Biscuit', type: 'sleep', detail: 'Night' }, at(23.2));
    if (i === 4) {
      const v = push({ dog: 'Biscuit', type: 'vomit', detail: 'Food', location: 'Inside', notes: 'Most of dinner' }, at(18.3));
      if (v) comments.push({ id: uid(), entry_id: v.id, timestamp: new Date(ts(v) + 40 * 60000).toISOString(), author: 'Sam', text: 'Walking around normally, playing with toys' });
    }
    [7, 12.5, 17.5, 22].forEach(h => push({ dog: 'Maple', type: 'pee', location: 'Yard' }, at(h)));
    [7.5, 18].forEach(h => push({ dog: 'Maple', type: 'meal', detail: mealName(at(h)), level: 'All', amount: '1 cup' }, at(h)));
    push({ dog: 'Maple', type: 'poop', consistency: 2, location: 'Walk' }, at(8));
    push({ dog: 'Maple', type: 'activity', detail: 'Walk', duration_min: 30, level: 'Medium' }, at(8));
    if (i % 7 === 3) push({ dog: 'Biscuit', type: 'weight', amount: (8 + (13 - i) * 0.15).toFixed(1) }, at(9));
  }
  entries.push(blankEntry({ dog: 'Biscuit', type: 'meds', detail: 'NexGard', timestamp: new Date(Date.now() - 5 * 86400000).toISOString(), logged_by: 'Sam' }));
  entries.push(blankEntry({ dog: 'Biscuit', type: 'care', detail: 'Nail trim', timestamp: new Date(Date.now() - 3 * 86400000).toISOString(), logged_by: 'Alex' }));
  return { dogs, people: ['Sam', 'Alex'], entries, comments, types: [{ label: 'Bully stick', emoji: '🥩', category: 'Food' }], sheetUrl: '' };
}
class DemoBackend implements Backend {
  private load(): Data { return lsGet(DEMO_KEY) || (() => { const d = seedDemo(); lsSet(DEMO_KEY, d); return d; })(); }
  async call(action: string, p: any = {}) {
    await new Promise(r => setTimeout(r, 120));
    const d = this.load();
    const now = new Date().toISOString();
    const clean = (e: Entry) => { const { _pending, ...rest } = e as any; return rest as Entry; };
    switch (action) {
      case 'bootstrap': return { ok: true, api: 2, ...d };
      case 'list': return { ok: true, api: 2, entries: d.entries, comments: d.comments };
      case 'add': {
        const have = new Set(d.entries.map(e => e.id));
        (p.entries as Entry[]).forEach(e => { if (!have.has(e.id)) d.entries.push({ ...clean(e), created_at: now, updated_at: now }); });
        break;
      }
      case 'update': {
        const i = d.entries.findIndex(e => e.id === p.entry.id);
        const e = { ...clean(p.entry), updated_at: now };
        if (i >= 0) d.entries[i] = e; else if (!p.fields) d.entries.push(e);
        break;
      }
      case 'delete': d.entries = d.entries.filter(e => e.id !== p.id); break;
      case 'addComment': if (!d.comments.some(c => c.id === p.comment.id)) d.comments.push({ ...p.comment, _pending: undefined }); break;
      case 'deleteComment': d.comments = d.comments.filter(c => c.id !== p.id); break;
      case 'uploadPhoto': return { ok: true, id: p.data };
      case 'saveDog': {
        const i = d.dogs.findIndex(x => x.name === p.originalName);
        if (d.dogs.some((x, j) => x.name === p.dog.name && j !== i)) throw new ApiError('dog_exists');
        if (i >= 0) d.dogs[i] = p.dog; else d.dogs.push(p.dog);
        if (p.originalName && p.originalName !== p.dog.name) d.entries.forEach(e => { if (e.dog === p.originalName) e.dog = p.dog.name; });
        lsSet(DEMO_KEY, d);
        return { ok: true, dogs: d.dogs };
      }
      case 'savePeople': d.people = p.people; lsSet(DEMO_KEY, d); return { ok: true, people: d.people };
      case 'saveTypes': d.types = p.types; lsSet(DEMO_KEY, d); return { ok: true, types: d.types };
    }
    lsSet(DEMO_KEY, d);
    return { ok: true };
  }
}

// ---------- store ----------
type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'bad_pin';
interface Lists { entries: Entry[]; comments: Comment[]; }

function applyOp(l: Lists, op: Op, pending: boolean): Lists {
  switch (op.kind) {
    case 'add': {
      const ids = new Set(l.entries.map(e => e.id));
      return { ...l, entries: [...l.entries, ...op.entries.filter(e => !ids.has(e.id)).map(e => ({ ...e, _pending: pending }))] };
    }
    case 'update': {
      const found = l.entries.some(e => e.id === op.entry.id);
      if (op.fields) {
        // An edit only carries the fields that changed. If the entry is gone, someone deleted it: leave it gone.
        const patch: any = { _pending: pending };
        op.fields.forEach(f => { patch[f] = (op.entry as any)[f]; });
        return found ? { ...l, entries: l.entries.map(x => x.id === op.entry.id ? { ...x, ...patch } : x) } : l;
      }
      const e = { ...op.entry, _pending: pending };
      return { ...l, entries: found ? l.entries.map(x => x.id === e.id ? e : x) : [...l.entries, e] };
    }
    case 'delete': return { ...l, entries: l.entries.filter(e => e.id !== op.id) };
    case 'comment': return l.comments.some(c => c.id === op.comment.id) ? l : { ...l, comments: [...l.comments, { ...op.comment, _pending: pending }] };
    case 'uncomment': return { ...l, comments: l.comments.filter(c => c.id !== op.id) };
  }
}

/** Which entries and follow-ups an op is about, so ops for the same one stay in order. */
function opIds(op: Op): string[] {
  switch (op.kind) {
    case 'add': return op.entries.map(e => e.id);
    case 'update': return [op.entry.id];
    case 'comment': return [op.comment.id, op.comment.entry_id];
    default: return [op.id];
  }
}
/** Rows typed into the Sheet by hand can have a blank or unreadable time. Fall back to when the row was made. */
const usable = (es: Entry[]) => es.map(e => isNaN(ts(e)) && e.created_at ? { ...e, timestamp: e.created_at } : e).filter(e => !isNaN(ts(e)));

/** The stored waiting list, minus anything that isn't a proper op (so a damaged list can't stop the app from opening). */
const validOps = (x: any): Op[] => !Array.isArray(x) ? [] : x.filter(o => o && (
  o.kind === 'add' ? Array.isArray(o.entries) && o.entries.every((e: any) => e?.id) : o.kind === 'update' ? o.entry?.id
    : o.kind === 'comment' ? o.comment?.id : (o.kind === 'delete' || o.kind === 'uncomment') && o.id));

const EMPTY: Data = { dogs: [], people: ['Grant', 'Cass'], entries: [], comments: [], types: [], sheetUrl: '' };

function useStore(cfg: Config) {
  const key = cfg.demo ? 'demo2' : cfg.url.slice(-24);
  const backend = useMemo<Backend>(() => cfg.demo ? new DemoBackend() : new RemoteBackend(cfg.url, cfg.pin), [cfg]);
  const [data, setData] = useState<Data>(() => {
    const d = { ...EMPTY, ...(lsGet(`pup.cache.${key}`) || {}) };
    for (const k of ['dogs', 'people', 'entries', 'comments', 'types'] as const) if (!Array.isArray(d[k])) (d as any)[k] = EMPTY[k];
    return d;
  });
  const boxKey = `pup.waiting.${key}`, oldBoxKey = `pup.outbox.${key}`, cacheKey = `pup.cache.${key}`, leaseKey = `pup.sending.${key}`;
  const [outbox, setOutbox] = useState<Op[]>(() => validOps(lsGet(boxKey)));
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [lastSync, setLastSync] = useState<number>(0);
  const [loaded, setLoaded] = useState<boolean>(() => Boolean(lsGet(cacheKey)));
  const outboxRef = useRef(outbox);
  const boxSaved = useRef(true);   // false while the phone's storage refuses to store the list
  const kept = useRef(new Set<string | undefined>()); // ops that made it into storage; the rest live only in this tab
  const flushing = useRef(false);
  const changes = useRef(0);       // goes up with every change made here, so a slower, older answer can be ignored
  const asked = useRef(0);
  const api = useRef(1);           // 2 once the script in the Sheet understands "only these fields changed"
  const me = useMemo(uid, []);

  useEffect(() => { saveCache(cacheKey, data); }, [data, cacheKey]);

  // The waiting list lives in storage, not in this tab: every open tab adds to and sends from the same one.
  const dropped = useRef(new Set<string | undefined>()); // sent or undone here, though a full phone may still have them stored
  const readBox = useCallback((): Op[] => {
    const list = validOps(lsGet(boxKey)).filter(o => !dropped.current.has(o.oid));
    return boxSaved.current ? list : [...list, ...outboxRef.current.filter(o => !kept.current.has(o.oid))];
  }, [boxKey]);
  const writeBox = useCallback((ops: Op[]) => {
    const ids = new Set(ops.map(o => o.oid));
    readBox().forEach(o => { if (!ids.has(o.oid)) dropped.current.add(o.oid); });
    outboxRef.current = ops;
    boxSaved.current = lsSet(boxKey, ops);
    if (!boxSaved.current) {
      // Unsent entries matter more than the offline copy of what's already in the Sheet.
      try { localStorage.removeItem(cacheKey); } catch { /* blocked */ }
      boxSaved.current = lsSet(boxKey, ops);
    }
    if (boxSaved.current) kept.current = ids;
    setOutbox(ops);
  }, [boxKey, cacheKey, readBox]);
  /** Matches this tab to the stored list. What left the list was sent by another tab, so it's in the Sheet now. */
  const catchUp = useCallback(() => {
    // An older version of this page keeps its own list. Take over whatever it left behind.
    const old = validOps(lsGet(oldBoxKey));
    if (old.length) { writeBox([...readBox(), ...old.map(o => ({ ...o, oid: uid() }))]); if (boxSaved.current) { try { localStorage.removeItem(oldBoxKey); } catch { /* blocked */ } } changes.current++; }
    const now = readBox(), left = new Set(now.map(o => o.oid));
    const sent = outboxRef.current.filter(o => !left.has(o.oid));
    if (!sent.length && now.length === outboxRef.current.length) return;
    changes.current++;
    if (sent.length) setData(d => { let l: Lists = { entries: d.entries, comments: d.comments }; sent.forEach(o => { l = applyOp(l, o, false); }); return { ...d, ...l }; });
    if (boxSaved.current) { outboxRef.current = now; kept.current = left; setOutbox(now); } else writeBox(now);
  }, [oldBoxKey, readBox, writeBox]);

  const handleErr = (e: any) => {
    const code = e?.code || 'error';
    setStatus(code === 'offline' ? 'offline' : code === 'bad_pin' ? 'bad_pin' : 'error');
  };

  const refresh = useCallback(async (): Promise<void> => {
    const at = changes.current, turn = ++asked.current;
    setStatus('syncing');
    try {
      const r = await backend.call('bootstrap');
      api.current = r.api || 1;
      if (turn !== asked.current) return;                 // a newer refresh is on its way
      if (at !== changes.current) {                       // something was logged or saved meanwhile, so this answer is out of date
        if (flushing.current) return;                     // sending ends with its own refresh
        return refresh();
      }
      setData({ dogs: r.dogs || [], people: r.people || ['Grant', 'Cass'], entries: usable(r.entries || []), comments: r.comments || [], types: r.types || [], sheetUrl: r.sheetUrl || '' });
      setLoaded(true);
      setLastSync(Date.now());
      setStatus('idle');
    } catch (e) { if (turn === asked.current) handleErr(e); }
  }, [backend]);

  /** Only one tab sends at a time. The claim runs out on its own if that tab is closed halfway. */
  const claim = useCallback(async (): Promise<boolean> => {
    const cur = lsGet(leaseKey);
    if (cur && cur.id !== me && cur.until > Date.now() && cur.until < Date.now() + 120000) return false;
    if (cur?.id !== me) {
      if (!lsSet(leaseKey, { id: me, until: Date.now() + 70000 })) return true;   // no storage means no other tab shares this list
      await new Promise(r => setTimeout(r, 30));
      if (lsGet(leaseKey)?.id !== me) return false;
    }
    lsSet(leaseKey, { id: me, until: Date.now() + 70000 });
    return true;
  }, [leaseKey, me]);

  const release = useCallback(() => {
    if (lsGet(leaseKey)?.id === me) { try { localStorage.removeItem(leaseKey); } catch { /* blocked */ } }
  }, [leaseKey, me]);

  const send = useCallback(async (op: Op) => {
    const strip = (e: Entry) => { const { _pending, ...rest } = e as any; return rest; };
    if (op.kind === 'add') await backend.call('add', { entries: op.entries.map(strip) });
    else if (op.kind === 'update') {
      let entry = strip(op.entry);
      if (op.fields && api.current < 2) {
        // Older script in the Sheet: it replaces the whole row, so start from what the row says now.
        const r = await backend.call('bootstrap');
        api.current = r.api || 1;
        if (api.current < 2) {
          const now = usable(r.entries || []).find((e: Entry) => e.id === entry.id);
          if (!now) return;
          const patch: any = {};
          op.fields.forEach(f => { patch[f] = entry[f]; });
          entry = { ...now, ...patch };
        }
      }
      await backend.call('update', { entry, fields: op.fields, op: op.oid });
    }
    else if (op.kind === 'delete') await backend.call('delete', { id: op.id });
    else if (op.kind === 'comment') { const { _pending, ...c } = op.comment as any; await backend.call('addComment', { comment: c }); }
    else await backend.call('deleteComment', { id: op.id });
  }, [backend]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    setStatus('syncing');
    let refused: any = null;
    const stuck = new Set<string>();
    try {
      for (;;) {
        // Deleting something always goes through, even when an earlier change to it was refused.
        const op = readBox().find(o => o.kind === 'delete' || o.kind === 'uncomment' ? !stuck.has('del ' + o.id) : !opIds(o).some(id => stuck.has(id)));
        if (!op) break;
        if (!await claim()) { setTimeout(() => flushRef.current(), 5000); break; }
        try { await send(op); } catch (e: any) {
          const code = String(e?.code || 'error');
          if (['offline', 'bad_response', 'bad_pin'].includes(code) || /lock timeout|timed out|too many times|quota/i.test(code)) throw e;
          // The Sheet refused this one. Keep it, and don't let it hold up everything logged after it.
          refused = e;
          opIds(op).forEach(id => stuck.add(op.kind === 'delete' || op.kind === 'uncomment' ? 'del ' + id : id));
          continue;
        }
        changes.current++;
        setData(d => ({ ...d, ...applyOp({ entries: d.entries, comments: d.comments }, op, false) }));
        let rest = readBox().filter(o => o.oid !== op.oid);
        if ((op.kind === 'delete' || op.kind === 'uncomment') && stuck.has(op.id)) {
          // It's gone, so the refused changes to it have nothing left to do.
          rest = rest.filter(o => o.kind === 'add' || o.kind === 'delete' || !opIds(o).includes(op.id))
            .map(o => o.kind === 'add' ? { ...o, entries: o.entries.filter(e => e.id !== op.id) } : o).filter(o => o.kind !== 'add' || o.entries.length);
          if (!rest.some(o => opIds(o).some(id => stuck.has(id)))) refused = null;
        }
        writeBox(rest);
      }
      flushing.current = false;
      release();
      await refresh();
      if (refused) handleErr(refused);
    } catch (e) {
      flushing.current = false;
      release();
      handleErr(e);
    }
  }, [refresh, readBox, writeBox, claim, release, send]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const queue = useCallback((op: Op) => {
    changes.current++;
    writeBox([...readBox(), { ...op, oid: uid() }]);
    setTimeout(flush, 0);
  }, [flush, readBox, writeBox]);

  useEffect(() => {
    kept.current = new Set(outboxRef.current.map(o => o.oid));
    catchUp();
    if (readBox().length) flush(); else refresh();
    const tick = () => { if (document.visibilityState === 'visible') { catchUp(); readBox().length ? flush() : refresh(); } };
    const iv = setInterval(tick, 45000);
    const onOnline = () => { catchUp(); flush(); };
    // A phone can close the app the moment it's put away. Let go of the claim so reopening it can send right away.
    const onHide = () => { if (document.visibilityState !== 'visible') release(); };
    const onStorage = (ev: StorageEvent) => { if (ev.key === boxKey) catchUp(); };
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', release);
    window.addEventListener('online', onOnline);
    window.addEventListener('storage', onStorage);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', release); document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', onOnline); window.removeEventListener('storage', onStorage); window.removeEventListener('pageshow', tick); };
  }, [flush, refresh, release, readBox, catchUp, boxKey]);

  const view = useMemo(() => {
    let l: Lists = { entries: data.entries, comments: data.comments };
    for (const op of outbox) l = applyOp(l, op, true);
    const ids = new Set(l.entries.map(e => e.id));
    return {
      entries: [...l.entries].sort((a, b) => ts(b) - ts(a)),
      comments: l.comments.filter(c => ids.has(c.entry_id)).sort((a, b) => ts(a) - ts(b)),
    };
  }, [data.entries, data.comments, outbox]);

  return {
    ...data, ...view, status, lastSync, loaded, pending: outbox.length, demo: Boolean(cfg.demo),
    add: (es: Entry[]) => queue({ kind: 'add', entries: es }),
    /** was = the entry as it looked when the edit started. Only what differs is sent. */
    update: (e: Entry, was: Entry) => { const fields = changedKeys(e, was); if (fields.length) queue({ kind: 'update', entry: e, fields }); },
    remove: (id: string) => queue({ kind: 'delete', id }),
    comment: (c: Comment) => queue({ kind: 'comment', comment: c }),
    uncomment: (id: string) => queue({ kind: 'uncomment', id }),
    refresh: () => (readBox().length ? flush() : refresh()),
    uploadPhoto: async (dataUrl: string): Promise<string> => (await backend.call('uploadPhoto', { data: dataUrl, name: `pup-${Date.now()}.jpg` })).id,
    saveDog: async (dog: Dog, was?: Dog) => {
      const originalName = was?.name;
      let next = dog;
      const fields = was && changedKeys(dog, was);
      if (api.current < 2) {
        // Older script in the Sheet: it replaces the whole row, so start from what the row says now.
        const r = await backend.call('bootstrap');
        api.current = r.api || 1;
        const now = (r.dogs || []).find((d: Dog) => d.name === originalName);
        if ((r.dogs || []).some((d: Dog) => d.name === dog.name && d !== now)) throw new ApiError('dog_exists');
        if (was && !now) throw new ApiError('dog_missing');
        if (now) { next = { ...now }; fields!.forEach(f => { (next as any)[f] = (dog as any)[f]; }); }
      }
      const r = await backend.call('saveDog', { dog: next, originalName, fields });
      changes.current++;
      const renamed = originalName && originalName !== dog.name;
      const fix = (e: Entry) => renamed && e.dog === originalName ? { ...e, dog: dog.name } : e;
      if (renamed) writeBox(readBox().map(o => o.kind === 'add' ? { ...o, entries: o.entries.map(fix) } : o.kind === 'update' ? { ...o, entry: fix(o.entry) } : o));
      setData(d => ({ ...d, dogs: r.dogs, entries: d.entries.map(fix) }));
    },
    savePeople: async (people: string[]) => {
      const base = data.people;
      let next = people;
      if (api.current < 2) { const r = await backend.call('bootstrap'); api.current = r.api || 1; next = mergeList<string>(r.people || base, base, people, x => x); }
      const r = await backend.call('savePeople', api.current < 2 ? { people: next } : { people, base });
      changes.current++;
      setData(d => ({ ...d, people: r.people }));
    },
    saveTypes: async (types: CustomType[]): Promise<CustomType[]> => {
      const base = data.types;
      let next = types;
      if (api.current < 2) { const r = await backend.call('bootstrap'); api.current = r.api || 1; next = mergeList<CustomType>(r.types || base, base, types, x => x.label); }
      const r = await backend.call('saveTypes', api.current < 2 ? { types: next } : { types, base });
      changes.current++;
      setData(d => ({ ...d, types: r.types }));
      return r.types;
    },
  };
}
type Store = ReturnType<typeof useStore>;

// ---------- stats ----------
interface DayStats { key: string; pee: number; poop: number; accident: number; vomit: number; meal: number; walks: number; water: number; activityMin: number; poopScores: number[]; }
function dayStats(entries: Entry[], days: string[]): DayStats[] {
  const map = new Map<string, DayStats>();
  days.forEach(k => map.set(k, { key: k, pee: 0, poop: 0, accident: 0, vomit: 0, meal: 0, walks: 0, water: 0, activityMin: 0, poopScores: [] }));
  for (const e of entries) {
    const s = map.get(dayKey(e.timestamp));
    if (!s) continue;
    if (e.type === 'pee') s.pee++;
    else if (e.type === 'poop') s.poop++;
    else if (e.type === 'accident') s.accident++;
    else if (e.type === 'vomit') s.vomit++;
    else if (e.type === 'meal') s.meal++;
    else if (e.type === 'water') s.water++;
    if (e.type === 'activity') { s.activityMin += Number(e.duration_min) || 0; if (e.detail === 'Walk') s.walks++; }
    if ((e.type === 'poop' || e.type === 'accident') && e.consistency !== '') s.poopScores.push(Number(e.consistency));
  }
  return days.map(k => map.get(k)!);
}

function lastOf(entries: Entry[], pred: (e: Entry) => boolean) {
  const now = Date.now();
  return entries.find(e => pred(e) && ts(e) <= now + 60000);
}

function gapsPerDay(events: Entry[], days: string[]) {
  const sorted = [...events].sort((a, b) => ts(a) - ts(b));
  const byDay = new Map<string, number[]>();
  sorted.forEach(e => { const k = dayKey(e.timestamp); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k)!.push(ts(e)); });
  return days.map(k => {
    const t = byDay.get(k) || [];
    const gaps: number[] = [];
    for (let i = 1; i < t.length; i++) gaps.push((t[i] - t[i - 1]) / 60000);
    return { key: k, longest: gaps.length ? Math.max(...gaps) : null, median: gaps.length ? median(gaps) : null };
  });
}

function afterMeal(entries: Entry[], pred: (e: Entry) => boolean, withinMin: number) {
  const asc = [...entries].sort((a, b) => ts(a) - ts(b));
  const out: number[] = [];
  asc.forEach((m, i) => {
    if (m.type !== 'meal') return;
    for (let j = i + 1; j < asc.length; j++) {
      const dt = (ts(asc[j]) - ts(m)) / 60000;
      if (dt > withinMin) break;
      if (pred(asc[j])) { out.push(dt); break; }
    }
  });
  return out;
}

// ---------- UI atoms ----------
function Chips<T extends string | number>({ options, value, onChange, render, multi, scroll }: {
  options: T[]; value: T | T[] | ''; onChange: (v: any) => void; render?: (o: T) => React.ReactNode; multi?: boolean; scroll?: boolean;
}) {
  const sel = (o: T) => multi ? (value as T[]).includes(o) : value === o;
  return (
    <div className={'chips' + (scroll ? ' scroll' : '')}>
      {options.map(o => (
        <button key={String(o)} type="button" className={'chip' + (sel(o) ? ' on' : '')}
          onClick={() => {
            if (multi) { const v = value as T[]; onChange(v.includes(o) ? v.filter(x => x !== o) : [...v, o]); }
            else onChange(value === o ? '' : o);
          }}>{render ? render(o) : String(o)}</button>
      ))}
    </div>
  );
}

function Sheet({ title, onClose, children, footer, className }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('locked');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('locked'); };
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className={'sheet ' + (className || '')} role="dialog" onClick={e => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <div className="field"><div className="field-label">{label}{hint && <span className="muted"> · {hint}</span>}</div>{children}</div>;
}

function Avatar({ dog, size = 40 }: { dog?: Dog; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (dog?.photo && !broken) return <img className="avatar" src={photoSrc(dog.photo)} alt={dog.name} style={{ width: size, height: size }} onError={() => setBroken(true)} />;
  return <span className="avatar" style={{ background: dogColor(dog), width: size, height: size, fontSize: size * 0.45 }}>{dog?.name?.[0] || '?'}</span>;
}

function DogDot({ dog, size = 10 }: { dog?: Dog; size?: number }) {
  return <span className="dog-dot" style={{ background: dogColor(dog), width: size, height: size }} />;
}

const Icon = {
  today: <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>,
  insights: <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 20V11M12 20V5M19 20v-6" /></svg>,
  history: <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></svg>,
  pack: <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><ellipse cx="12" cy="16" rx="5" ry="4" /><circle cx="5.5" cy="10" r="2.2" /><circle cx="9.5" cy="6" r="2.2" /><circle cx="14.5" cy="6" r="2.2" /><circle cx="18.5" cy="10" r="2.2" /></svg>,
  plus: <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>,
};

function PhotoPicker({ value, onChange, upload, label = 'Add photo' }: { value: string; onChange: (id: string) => void; upload: (dataUrl: string) => Promise<string>; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const pick = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr('');
    try {
      const data = await compressImage(f);
      onChange(await upload(data));
    } catch (e: any) {
      setErr(e?.code === 'offline' ? 'Photos need a connection. Try again when you have signal.' : 'Could not add that photo.');
    }
    setBusy(false);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="photo-pick">
      {value && <div className="photo-prev"><img src={photoSrc(value)} alt="" /><button className="chip" onClick={() => onChange('')}>Remove</button></div>}
      {!value && <button className="btn ghost" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : `📷 ${label}`}</button>}
      <input ref={input} type="file" accept="image/*" hidden onChange={e => pick(e.target.files?.[0])} />
      {err && <div className="error">{err}</div>}
    </div>
  );
}

// ---------- entry form ----------
interface FormProps {
  initial: Entry; initialDogs?: string[]; isNew: boolean; store: Store; me: string;
  onSave: (entries: Entry[]) => void; onDelete?: () => void; onClose: () => void;
}
function EntrySheet({ initial, initialDogs, isNew, store, me, onSave, onDelete, onClose }: FormProps) {
  const { dogs, people } = store;
  const [e, setE] = useState<Entry>(initial);
  const [dogSel, setDogSel] = useState<string[]>(initialDogs?.length ? initialDogs : initial.dog ? [initial.dog] : dogs.length === 1 ? [dogs[0].name] : []);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (p: Partial<Entry>) => setE(x => ({ ...x, ...p }));
  const when = new Date(e.timestamp);
  const dogObj = dogs.find(d => d.name === dogSel[0]);
  const flags = flagList(e.flags);
  const setFlags = (f: string[]) => set({ flags: f.join('|') });
  const meds = dogObj ? parseMeds(dogObj).map(m => m.name) : [];
  const shift = (min: number) => set({ timestamp: new Date(Date.now() - min * 60000).toISOString() });
  const valid = dogSel.length > 0 && (!['weight', 'temp'].includes(e.type) || e.amount !== '');
  const title = e.type === 'custom' ? e.detail || 'Custom' : TYPE_INFO[e.type]?.label || e.type;

  const save = () => {
    if (!valid) return;
    const base = { ...e, logged_by: e.logged_by || me };
    if (base.type === 'meal' && !base.detail) base.detail = mealName(new Date(base.timestamp));
    onSave(dogSel.map((d, i) => ({ ...base, dog: d, id: i === 0 ? base.id : uid() })));
  };

  return (
    <Sheet title={`${entryIcon(e, store.types)} ${isNew ? '' : 'Edit '}${title}`} onClose={onClose}
      footer={<>
        {!isNew && onDelete && (confirmDel
          ? <button className="btn danger" onClick={onDelete}>Tap again to delete</button>
          : <button className="btn ghost" onClick={() => setConfirmDel(true)}>Delete</button>)}
        <button className="btn primary grow" disabled={!valid} onClick={save}>{isNew ? 'Save' : 'Save changes'}</button>
      </>}>
      {dogs.length > 1 && <Field label="Dog">
        <div className="chips">
          {dogs.map(d => {
            const on = dogSel.includes(d.name);
            return <button key={d.name} className={'chip' + (on ? ' on' : '')} onClick={() => {
              if (isNew) setDogSel(on ? dogSel.filter(x => x !== d.name) : [...dogSel, d.name]);
              else setDogSel([d.name]);
            }}><Avatar dog={d} size={22} /> {d.name}</button>;
          })}
        </div>
      </Field>}

      <Field label="When">
        <input type="datetime-local" className="input" value={toLocalInput(when)}
          onChange={ev => { const d = new Date(ev.target.value); if (!isNaN(d.getTime())) set({ timestamp: d.toISOString() }); }} />
        <Chips scroll options={[0, 5, 15, 30, 60]} value="" onChange={v => v !== '' && shift(v)} render={m => m === 0 ? 'Now' : `${m < 60 ? m + 'm' : '1h'} ago`} />
      </Field>

      {(e.type === 'pee' || e.type === 'poop') && (
        <Field label="Where">
          <Chips options={OUTSIDE_SPOTS} value={e.location} onChange={v => set({ location: v })} />
          <button className="link-btn" onClick={() => set({ type: 'accident', detail: e.type === 'pee' ? 'Pee' : 'Poop', location: '' })}>It was an accident inside →</button>
        </Field>
      )}

      {e.type === 'accident' && <>
        <Field label="What"><Chips options={['Pee', 'Poop', 'Both']} value={e.detail} onChange={v => set({ detail: v })} /></Field>
        <Field label="Where in the house"><Chips options={ROOMS} value={e.location} onChange={v => set({ location: v })} /></Field>
        <Field label="Details"><Chips options={ACCIDENT_FLAGS} value={flags} multi onChange={setFlags} /></Field>
      </>}

      {(e.type === 'poop' || (e.type === 'accident' && e.detail !== 'Pee')) && <>
        <Field label="Consistency" hint="2 is ideal">
          <div className="scale">
            {CONSISTENCY.map(c => (
              <button key={c.v} className={'scale-btn c' + c.v + (e.consistency === c.v ? ' on' : '')} onClick={() => set({ consistency: e.consistency === c.v ? '' : c.v })}>
                <b>{c.v}</b><span>{c.label}</span><small>{c.hint}</small>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Anything off?"><Chips options={POOP_FLAGS} value={flags.filter(f => POOP_FLAGS.includes(f))} multi onChange={(f: string[]) => setFlags([...flags.filter(x => !POOP_FLAGS.includes(x)), ...f])} /></Field>
      </>}

      {e.type === 'vomit' && <>
        <Field label="What it looked like"><Chips options={VOMIT_KINDS} value={e.detail} onChange={v => set({ detail: v })} /></Field>
        <Field label="Where"><Chips options={['Inside', 'Outside', 'Crate']} value={e.location} onChange={v => set({ location: v })} /></Field>
        <Field label="Anything else?"><Chips options={VOMIT_FLAGS} value={flags} multi onChange={setFlags} /></Field>
      </>}

      {e.type === 'meal' && <>
        <Field label="Meal"><Chips options={['Breakfast', 'Lunch', 'Dinner', 'Snack']} value={e.detail || mealName(when)} onChange={v => set({ detail: v })} /></Field>
        <Field label="How much was eaten"><Chips options={ATE} value={e.level} onChange={v => set({ level: v })} /></Field>
        <Field label="Food and amount">
          <input className="input" placeholder={dogObj?.meal_amount ? `${dogObj.meal_amount} ${dogObj.food}` : 'e.g. 1/4 cup dry + wet pouch'} value={e.amount} onChange={ev => set({ amount: ev.target.value })} />
          {dogObj && (dogObj.meal_amount || dogObj.food) && !e.amount && <button className="link-btn" onClick={() => set({ amount: [dogObj.meal_amount, dogObj.food].filter(Boolean).join(' ') })}>Use usual: {[dogObj.meal_amount, dogObj.food].filter(Boolean).join(' ')}</button>}
        </Field>
      </>}

      {e.type === 'water' && <Field label="How much"><Chips options={WATER} value={e.level} onChange={v => set({ level: v })} /></Field>}

      {e.type === 'treat' && <>
        <Field label="What"><input className="input" placeholder="e.g. bully stick, training bits" value={e.detail} onChange={ev => set({ detail: ev.target.value })} /></Field>
        <Field label="How many"><input className="input" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>
      </>}

      {e.type === 'activity' && <>
        <Field label="What"><Chips options={ACTIVITIES} value={e.detail} onChange={v => set({ detail: v })} /></Field>
        <Field label="Minutes">
          <Chips scroll options={DURATIONS} value={e.duration_min === '' ? '' : Number(e.duration_min)} onChange={v => set({ duration_min: v === '' ? '' : v })} />
        </Field>
        <Field label="Energy level"><Chips options={ENERGY} value={e.level} onChange={v => set({ level: v })} /></Field>
      </>}

      {e.type === 'sleep' && <Field label="Kind"><Chips options={SLEEPS} value={e.detail} onChange={v => set({ detail: v })} /></Field>}

      {e.type === 'care' && <Field label="What"><Chips options={CARE} value={e.detail} onChange={v => set({ detail: v })} /></Field>}

      {e.type === 'meds' && <>
        <Field label="Medication">
          {meds.length > 0 && <Chips options={meds} value={e.detail} onChange={v => set({ detail: v })} />}
          <input className="input" placeholder="Name" value={e.detail} onChange={ev => set({ detail: ev.target.value })} />
        </Field>
        <Field label="Dose"><input className="input" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>
      </>}

      {e.type === 'weight' && <Field label="Weight (lb)"><input className="input" type="number" inputMode="decimal" step="0.1" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>}
      {e.type === 'temp' && <Field label="Temperature (°F)" hint="normal is about 101–102.5"><input className="input" type="number" inputMode="decimal" step="0.1" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>}
      {e.type === 'hazard' && <Field label="What was it?"><input className="input" placeholder="e.g. mold in Kong, ate a sock" value={e.detail} onChange={ev => set({ detail: ev.target.value })} /></Field>}

      <Field label="Notes"><textarea className="input" rows={2} value={e.notes} onChange={ev => set({ notes: ev.target.value })} placeholder={e.type === 'note' ? 'What happened?' : 'Optional'} /></Field>

      <Field label="Photo"><PhotoPicker value={e.photo} onChange={id => set({ photo: id })} upload={store.uploadPhoto} /></Field>

      {people.length > 1 && <Field label="Logged by"><Chips options={people} value={e.logged_by || me} onChange={v => set({ logged_by: v || me })} /></Field>}
    </Sheet>
  );
}

// ---------- pickers ----------
function allButtons(types: CustomType[]): Button[] {
  return [...BUTTONS, ...types.map(t => ({ key: 'custom:' + t.label, label: t.label, icon: t.emoji || '⭐', preset: { type: 'custom' as EntryType, detail: t.label }, instant: true, category: CATEGORIES.includes(t.category) ? t.category : 'Care' }))];
}

function LogPicker({ types, onPick, onClose, onManage }: { types: CustomType[]; onPick: (b: Button) => void; onClose: () => void; onManage: () => void }) {
  const btns = allButtons(types);
  return (
    <Sheet title="Log something" onClose={onClose}>
      {CATEGORIES.map(cat => (
        <div key={cat} className="picker-section">
          <h3 className="picker-head">{cat}</h3>
          <div className="type-grid">
            {btns.filter(b => b.category === cat).map(b => (
              <button key={b.key} className={'type-btn t-' + (b.preset.type || '')} onClick={() => onPick(b)}><span className="type-ico">{b.icon}</span>{b.label}</button>
            ))}
          </div>
        </div>
      ))}
      <button className="link-btn" onClick={onManage}>+ Make your own button</button>
      <div className="muted small" style={{ paddingBottom: 16 }}>Most buttons save right away. Meds, weight, temperature, hazard and notes ask for a detail first.</div>
    </Sheet>
  );
}

function WhoSheet({ dogs, label, onPick, onClose }: { dogs: Dog[]; label: string; onPick: (names: string[]) => void; onClose: () => void }) {
  return (
    <Sheet title={`${label}: who?`} onClose={onClose} className="small-sheet">
      <div className="who-grid">
        {dogs.map(d => <button key={d.name} className="who-btn" onClick={() => onPick([d.name])}><Avatar dog={d} size={64} /><span>{d.name}</span></button>)}
        {dogs.length > 1 && <button className="who-btn" onClick={() => onPick(dogs.map(d => d.name))}><span className="avatar both" style={{ width: 64, height: 64 }}>🐾</span><span>Both</span></button>}
      </div>
    </Sheet>
  );
}

// ---------- quick follow-up chips (shown in the toast) ----------
function chipOptions(k: ChipKey): { label: string; patch: Partial<Entry>; test: (e: Entry) => boolean }[] {
  switch (k) {
    case 'where': return ['Yard', 'Walk', 'Pad'].map(v => ({ label: v, patch: { location: v }, test: e => e.location === v }));
    case 'consistency': return CONSISTENCY.map(c => ({ label: `${c.v} ${c.label}`, patch: { consistency: c.v }, test: e => e.consistency === c.v }));
    case 'what': return ['Pee', 'Poop', 'Both'].map(v => ({ label: v, patch: { detail: v }, test: e => e.detail === v }));
    case 'vomit': return ['Food', 'Liquid', 'Foam', 'Mucus'].map(v => ({ label: v, patch: { detail: v }, test: e => e.detail === v }));
    case 'ate': return ATE.map(v => ({ label: v === 'All' ? 'Ate all' : v, patch: { level: v }, test: e => e.level === v }));
    case 'minutes': return [10, 20, 30, 45].map(v => ({ label: `${v} min`, patch: { duration_min: v }, test: e => e.duration_min === v }));
    case 'energy': return ENERGY.map(v => ({ label: v, patch: { level: v }, test: e => e.level === v }));
    case 'sleepKind': return SLEEPS.map(v => ({ label: v, patch: { detail: v }, test: e => e.detail === v }));
  }
}

function LogToast({ entries, chips, onPatch, onDetails, onUndo, onClose }: {
  entries: Entry[]; chips?: ChipKey; onPatch: (p: Partial<Entry>) => void; onDetails?: () => void; onUndo: () => void; onClose: () => void;
}) {
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setTimeout(onClose, chips ? 9000 : 5000); return () => clearTimeout(t); }, [tick]);
  const e = entries[0];
  const opts = chips ? chipOptions(chips) : [];
  return (
    <div className="toast" role="status">
      <div className="toast-row">
        <span><b>Logged</b> {entries.map(x => x.dog).join(' & ')}: {describe(e).toLowerCase()} · {fmtTime(e.timestamp)}</span>
      </div>
      {opts.length > 0 && <div className="toast-chips">{opts.map(o => (
        <button key={o.label} className={o.test(e) ? 'on' : ''} onClick={() => { onPatch(o.patch); setTick(t => t + 1); }}>{o.label}</button>
      ))}</div>}
      <div className="toast-actions">
        {onDetails && <button onClick={onDetails}>Add details</button>}
        <button onClick={onUndo}>Undo</button>
      </div>
    </div>
  );
}

function SimpleToast({ msg, onClose }: { msg: string; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 2500); return () => clearTimeout(t); }, [msg]);
  return <div className="toast" role="status"><div className="toast-row"><span>{msg}</span></div></div>;
}

// ---------- entry row + detail ----------
function EntryRow({ e, dog, showDog, types, commentCount, onTap }: { e: Entry; dog?: Dog; showDog: boolean; types: CustomType[]; commentCount: number; onTap: () => void }) {
  const flags = flagList(e.flags);
  return (
    <button className={'entry' + (e._pending ? ' pending' : '')} onClick={onTap}>
      <span className={'entry-ico t-' + e.type}>{entryIcon(e, types)}</span>
      <span className="entry-main">
        <span className="entry-title">{describe(e)}{needsAttention(e) && <span className="tag warn">watch</span>}</span>
        <span className="entry-sub">
          {showDog && <><DogDot dog={dog} size={8} /> {e.dog} · </>}
          {e.logged_by && <>with {e.logged_by}</>}
          {flags.length > 0 && <> · {flags.join(', ')}</>}
          {e._pending && <> · saving…</>}
        </span>
        {e.notes && <span className="entry-note">{e.notes}</span>}
      </span>
      <span className="entry-side">
        <span className="entry-time">{fmtTime(e.timestamp)}</span>
        <span className="entry-badges">
          {e.photo && <img className="thumb" src={photoSrc(e.photo)} alt="" loading="lazy" />}
          {commentCount > 0 && <span className="badge">💬 {commentCount}</span>}
        </span>
      </span>
    </button>
  );
}

function DetailSheet({ entry, store, me, onEdit, onClose }: { entry: Entry; store: Store; me: string; onEdit: () => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const comments = store.comments.filter(c => c.entry_id === entry.id);
  const dog = store.dogs.find(d => d.name === entry.dog);
  const flags = flagList(entry.flags);
  const send = () => {
    const t = text.trim();
    if (!t) return;
    store.comment({ id: uid(), entry_id: entry.id, timestamp: new Date().toISOString(), author: me, text: t });
    setText('');
  };
  return (
    <Sheet title={<>{entryIcon(entry, store.types)} {describe(entry)}</>} onClose={onClose}
      footer={<div className="comment-bar">
        <input className="input" placeholder="Add a follow-up…" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') send(); }} />
        <button className="btn primary" disabled={!text.trim()} onClick={send}>Send</button>
      </div>}>
      <div className="detail-meta">
        <Avatar dog={dog} size={32} />
        <div>
          <b>{entry.dog}</b> · with {entry.logged_by || '—'}
          <div className="muted small">{fmtDay(dayKey(entry.timestamp))} at {fmtTime(entry.timestamp)}</div>
        </div>
        <button className="btn ghost small-btn" onClick={onEdit}>Edit</button>
      </div>
      {flags.length > 0 && <div className="chips" style={{ marginBottom: 10 }}>{flags.map(f => <span key={f} className="chip static">{f}</span>)}</div>}
      {entry.notes && <p className="detail-notes">{entry.notes}</p>}
      {entry.photo && <a href={entry.photo.startsWith('data:') ? undefined : `https://drive.google.com/file/d/${entry.photo}/view`} target="_blank" rel="noreferrer"><img className="detail-photo" src={photoSrc(entry.photo)} alt="" /></a>}
      <h3 className="comments-head">Follow-ups {comments.length > 0 && <span className="muted small">{comments.length}</span>}</h3>
      {comments.length === 0 && <div className="muted small">Add how she's doing later, like "eating fine now" or "still lethargic".</div>}
      {comments.map(c => (
        <div key={c.id} className={'comment' + (c._pending ? ' pending' : '')}>
          <span className="comment-av">{(c.author || '?')[0]}</span>
          <div className="comment-body">
            <div><b>{c.author}</b> <span className="muted small">{fmtDay(dayKey(c.timestamp))} {fmtTime(c.timestamp)}</span></div>
            <div>{c.text}</div>
          </div>
          {c.author === me && <button className="icon-btn tiny" aria-label="Delete follow-up" onClick={() => store.uncomment(c.id)}>✕</button>}
        </div>
      ))}
    </Sheet>
  );
}

// ---------- today ----------
function StatusCard({ dog, entries, compact }: { dog: Dog; entries: Entry[]; compact?: boolean }) {
  const [, force] = useState(0);
  useEffect(() => { const iv = setInterval(() => force(x => x + 1), 30000); return () => clearInterval(iv); }, []);
  const mine = entries.filter(e => e.dog === dog.name);
  const now = Date.now();
  const lastPee = lastOf(mine, isPeeEvent);
  const lastPoop = lastOf(mine, isPoopEvent);
  const lastMeal = lastOf(mine, e => e.type === 'meal');
  const lastAcc = lastOf(mine, e => e.type === 'accident');
  const sleep = sleepState(mine);
  const interval = pottyIntervalMin(dog);
  const dueAt = lastPee ? ts(lastPee) + interval.min * 60000 : null;
  const left = dueAt ? dueAt - now : null;
  const pct = lastPee ? Math.min(1, (now - ts(lastPee)) / (interval.min * 60000)) : 0;
  const overdue = left != null && left < 0;
  const soon = left != null && left >= 0 && left < 20 * 60000;
  const firstEntry = mine.length ? ts(mine[mine.length - 1]) : now;
  const accFree = lastAcc ? now - ts(lastAcc) : now - firstEntry;
  const medsDue = parseMeds(dog).map(m => {
    const last = lastOf(mine, e => e.type === 'meds' && e.detail.toLowerCase() === m.name.toLowerCase());
    return { ...m, due: last ? ts(last) + m.every * 86400000 : null };
  });
  const since = (e?: Entry) => e ? <><b>{fmtDur(now - ts(e))}</b><small>{fmtTime(e.timestamp)}</small></> : <><b>—</b><small>none yet</small></>;

  return (
    <section className={'card status' + (compact ? ' compact' : '')} style={{ ['--dog' as any]: dogColor(dog) }}>
      <header className="status-head">
        <div className="status-name"><Avatar dog={dog} size={compact ? 34 : 44} /><div><h2>{dog.name}</h2>{!compact && ageLabel(dog) && <span className="muted small">{ageLabel(dog)}</span>}</div></div>
        <div className={'potty' + (overdue ? ' over' : soon ? ' soon' : '')}>
          <span className="potty-label">{!lastPee ? 'Potty timer' : overdue ? 'Potty break overdue' : 'Next potty break'}</span>
          <span className="potty-val">{!lastPee ? 'log a pee' : overdue ? `${fmtDur(-left!)} over` : `in ${fmtDur(left!)}`}</span>
          <span className="potty-bar"><span style={{ width: `${pct * 100}%` }} /></span>
        </div>
      </header>
      <div className="since-grid">
        <div><span className="since-k">💧 Pee</span>{since(lastPee)}</div>
        <div><span className="since-k">💩 Poop</span>{since(lastPoop)}</div>
        <div><span className="since-k">🥣 Meal</span>{since(lastMeal)}</div>
        <div className={sleep?.asleep ? 'asleep' : ''}><span className="since-k">{sleep?.asleep ? '😴 Asleep' : '☀️ Awake'}</span>{sleep ? <><b>{fmtDur(now - sleep.since)}</b><small>since {fmtTime(new Date(sleep.since))}</small></> : <><b>—</b><small>log sleep</small></>}</div>
      </div>
      {(!compact || medsDue.some(m => m.due && m.due - now < 3 * 86400000)) && <div className="status-foot">
        {!compact && <span>{lastAcc ? <>Accident-free for <b>{fmtDur(accFree)}</b></> : <>No accidents logged</>}</span>}
        {medsDue.filter(m => !compact || (m.due && m.due - now < 3 * 86400000)).map(m => <span key={m.name} className={m.due && m.due < now ? 'due' : ''}>💊 {m.name}: {m.due ? (m.due < now ? <b>due now</b> : <>due in <b>{fmtDur(m.due - now)}</b></>) : 'no dose logged'}</span>)}
      </div>}
    </section>
  );
}

function QuickRow({ buttons, onTap, onMore }: { buttons: Button[]; onTap: (b: Button) => void; onMore: () => void }) {
  return (
    <section className="quick">
      {buttons.map(b => <button key={b.key} className={'quick-btn t-' + (b.preset.type || '')} onClick={() => onTap(b)}><span>{b.icon}</span>{b.label}</button>)}
      <button className="quick-btn more" onClick={onMore}><span>＋</span>More</button>
    </section>
  );
}

function TipsCard({ onClose }: { onClose: () => void }) {
  return (
    <section className="card tips">
      <b>How it works</b>
      <ul>
        <li>Tap a button and it's saved. That's it.</li>
        <li>Want more detail? Tap a choice on the pop-up (like poop firmness) or "Add details".</li>
        <li>Tap anything in the list to add notes, a photo, or a follow-up.</li>
      </ul>
      <button className="btn ghost small-btn" onClick={onClose}>Got it</button>
    </section>
  );
}

function InstallBanner({ onClose }: { onClose: () => void }) {
  return (
    <section className="card install">
      <span>📲 <b>Put Pup Log on your Home Screen.</b> In Safari, tap the Share button, then <b>Add to Home Screen</b>. It opens like an app after that.</span>
      <button className="icon-btn tiny" onClick={onClose} aria-label="Dismiss">✕</button>
    </section>
  );
}

function TodayScreen({ store, dogFilter, quick, onQuick, onMore, openDetail, openVet }: {
  store: Store; dogFilter: string; quick: Button[]; onQuick: (b: Button) => void; onMore: () => void; openDetail: (e: Entry) => void; openVet: () => void;
}) {
  // null means "today", so a phone left open overnight moves on to the new day by itself.
  const [picked, setPicked] = useState<string | null>(null);
  const [, force] = useState(0);
  useEffect(() => {
    const again = () => force(x => x + 1);
    const iv = setInterval(again, 30000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', again); };
  }, []);
  const today = dayKey(new Date());
  const day = picked ?? today;
  const setDay = (k: string) => setPicked(k === today ? null : k);
  const [tips, setTips] = useState<boolean>(() => !lsGet('pup.tipsSeen'));
  const standalone = (navigator as any).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const [install, setInstall] = useState<boolean>(() => ios && !standalone && !lsGet('pup.installSeen'));
  const isToday = day === today;
  const dogs = dogFilter === 'all' ? store.dogs : store.dogs.filter(d => d.name === dogFilter);
  const dayEntries = store.entries.filter(e => dayKey(e.timestamp) === day && (dogFilter === 'all' || e.dog === dogFilter));
  const counts = useMemo(() => { const m: Record<string, number> = {}; store.comments.forEach(c => { m[c.entry_id] = (m[c.entry_id] || 0) + 1; }); return m; }, [store.comments]);
  const s = dayStats(dayEntries, [day])[0];

  return (
    <div className="screen">
      {install && <InstallBanner onClose={() => { setInstall(false); lsSet('pup.installSeen', true); }} />}
      {isToday && dogs.map(d => <StatusCard key={d.name} dog={d} entries={store.entries} compact={dogs.length > 1} />)}
      {!store.loaded && <div className="card muted">Loading…</div>}
      {store.loaded && store.dogs.length === 0 && <div className="card">No dogs yet. Add one on the Pack tab.</div>}

      {store.dogs.length > 0 && <QuickRow buttons={quick} onTap={onQuick} onMore={onMore} />}
      {tips && <TipsCard onClose={() => { setTips(false); lsSet('pup.tipsSeen', true); }} />}

      <div className="day-nav">
        <button className="icon-btn" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
        <label className="day-label">
          {fmtDay(day)}
          <input type="date" value={day} max={dayKey(new Date())} onChange={ev => ev.target.value && setDay(ev.target.value)} />
        </label>
        <button className="icon-btn" disabled={isToday} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        {!isToday && <button className="chip" onClick={() => setDay(dayKey(new Date()))}>Today</button>}
      </div>

      <div className="summary">
        <div><b>{s.pee}</b><span>Pees</span></div>
        <div><b>{s.poop}</b><span>Poops</span></div>
        <div><b>{s.walks}</b><span>Walks</span></div>
        <div><b>{s.meal}</b><span>Meals</span></div>
        <div className={s.accident ? 'bad' : ''}><b>{s.accident}</b><span>Accidents</span></div>
        {s.vomit > 0 && <div className="bad"><b>{s.vomit}</b><span>Vomits</span></div>}
      </div>

      <section className="card list">
        {dayEntries.length === 0 && <div className="empty">Nothing logged {isToday ? 'yet today' : 'this day'}.</div>}
        {dayEntries.map(e => <EntryRow key={e.id} e={e} dog={store.dogs.find(d => d.name === e.dog)} showDog={dogFilter === 'all' && store.dogs.length > 1} types={store.types} commentCount={counts[e.id] || 0} onTap={() => openDetail(e)} />)}
      </section>
      <button className="btn ghost wide" onClick={openVet}>🩺 Vet report</button>
    </div>
  );
}

// ---------- vet report ----------
function vetText(dog: string, hours: number, entries: Entry[], comments: Comment[]) {
  const since = Date.now() - hours * 3600000;
  const list = entries.filter(e => e.dog === dog && ts(e) >= since).sort((a, b) => ts(a) - ts(b));
  const n = (f: (e: Entry) => boolean) => list.filter(f).length;
  const scores = list.filter(e => e.consistency !== '').map(e => Number(e.consistency));
  const meals = list.filter(e => e.type === 'meal');
  const lines = [
    `${dog} — last ${hours < 48 ? hours + ' hours' : Math.round(hours / 24) + ' days'} (as of ${new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`,
    `Vomits: ${n(e => e.type === 'vomit')} · Poops: ${n(e => e.type === 'poop')}${scores.length ? ` (avg score ${mean(scores).toFixed(1)}/5, 2 = firm)` : ''} · Accidents: ${n(e => e.type === 'accident')}`,
    `Pees: ${n(e => e.type === 'pee')} · Meals: ${meals.length}${meals.filter(m => m.level).length ? ` (fully eaten ${meals.filter(m => m.level === 'All').length}/${meals.filter(m => m.level).length})` : ''} · Water: ${n(e => e.type === 'water')}`,
    '',
  ];
  let lastDay = '';
  for (const e of list) {
    const k = dayKey(e.timestamp);
    if (k !== lastDay) { lines.push(fmtDay(k) + ':'); lastDay = k; }
    const flags = flagList(e.flags);
    lines.push(`  ${fmtTime(e.timestamp)}  ${describe(e)}${flags.length ? ' [' + flags.join(', ') + ']' : ''}${e.notes ? ' — ' + e.notes : ''}${needsAttention(e) ? '  ⚠' : ''}`);
    comments.filter(c => c.entry_id === e.id).forEach(c => lines.push(`      ↳ ${fmtTime(c.timestamp)} ${c.author}: ${c.text}`));
  }
  if (!list.length) lines.push('Nothing logged in this window.');
  return lines.join('\n');
}

function VetSheet({ store, dogFilter, onClose }: { store: Store; dogFilter: string; onClose: () => void }) {
  const [dog, setDog] = useState(dogFilter !== 'all' ? dogFilter : store.dogs[0]?.name || '');
  const [hours, setHours] = useState(48);
  const [copied, setCopied] = useState(false);
  const text = vetText(dog, hours, store.entries, store.comments);
  const share = async () => {
    if (await shareOrCopy(`${dog} vet report`, text) === 'copied') { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };
  return (
    <Sheet title="🩺 Vet report" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={() => window.print()}>Print / PDF</button>
        <button className="btn primary grow" onClick={share}>{copied ? 'Copied' : 'Share or copy'}</button>
      </>}>
      <div className="filters no-print">
        {store.dogs.length > 1 && <Chips options={store.dogs.map(d => d.name)} value={dog} onChange={v => v && setDog(v)} />}
        <Chips options={[24, 48, 72, 168]} value={hours} onChange={v => v && setHours(v)} render={h => h < 168 ? `${h}h` : '7 days'} />
      </div>
      <pre id="vet-print" className="vet-text">{text}</pre>
    </Sheet>
  );
}

// ---------- charts ----------
function useTip() {
  const [tip, setTip] = useState<{ x: number; y: number; body: React.ReactNode } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const show = (ev: React.PointerEvent | React.MouseEvent, body: React.ReactNode) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: ev.clientX - r.left, y: ev.clientY - r.top, body });
  };
  const el = tip && <div className="tip" style={{ left: Math.min(Math.max(tip.x, 70), (ref.current?.clientWidth || 300) - 70), top: tip.y }}>{tip.body}</div>;
  return { ref, show, hide: () => setTip(null), el };
}

function ChartCard({ title, sub, children, table }: { title: string; sub?: React.ReactNode; children: React.ReactNode; table?: { head: string[]; rows: (string | number)[][] } }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="card chart-card">
      <header className="chart-head">
        <div><h3>{title}</h3>{sub && <div className="muted small">{sub}</div>}</div>
        {table && <button className="chip small-chip" onClick={() => setShowTable(!showTable)}>{showTable ? 'Chart' : 'Table'}</button>}
      </header>
      {showTable && table ? (
        <div className="table-wrap"><table><thead><tr>{table.head.map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
      ) : children}
    </section>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return <div className="legend">{items.map(i => <span key={i.label}><i style={{ background: i.color }} />{i.label}</span>)}</div>;
}

const W = 340, H = 170, PL = 26, PR = 6, PT = 10, PB = 22;
function niceMax(v: number) { if (v <= 4) return 4; if (v <= 6) return 6; if (v <= 10) return 10; const p = Math.pow(10, Math.floor(Math.log10(v))); return Math.ceil(v / p) * p; }
function xLabels(keys: string[]) {
  const step = Math.ceil(keys.length / 7);
  const last = keys.length - 1;
  return keys.map((k, i) => {
    const show = i === last || (i % step === 0 && last - i >= Math.ceil(step / 2 + 0.5));
    return show ? fromDayKey(k).toLocaleDateString([], { month: 'numeric', day: 'numeric' }) : '';
  });
}
function roundTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  r = Math.max(0, Math.min(r, h));
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
}

function StackedBars({ keys, series }: { keys: string[]; series: { label: string; color: string; values: number[] }[] }) {
  const tip = useTip();
  const totals = keys.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const max = niceMax(Math.max(1, ...totals));
  const iw = W - PL - PR, ih = H - PT - PB;
  const bw = iw / keys.length;
  const barW = Math.max(3, Math.min(26, bw - 4));
  const y = (v: number) => PT + ih - (v / max) * ih;
  const labels = xLabels(keys);
  const body = (i: number, k: string) => <><b>{fmtDay(k)}</b>{series.map(s => <div key={s.label}><i style={{ background: s.color }} />{s.label}: {s.values[i]}</div>)}</>;
  return (
    <div className="chart" ref={tip.ref} onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {[0, 0.5, 1].map(f => <g key={f}><line x1={PL} x2={W - PR} y1={y(max * f)} y2={y(max * f)} className="grid" /><text x={PL - 5} y={y(max * f) + 3} className="axis" textAnchor="end">{Math.round(max * f)}</text></g>)}
        {keys.map((k, i) => {
          const cx = PL + bw * i + bw / 2;
          let acc = 0;
          const segs = series.map((s, si) => {
            const v = s.values[i];
            if (!v) return null;
            const y0 = y(acc), y1 = y(acc + v);
            acc += v;
            const isTop = series.slice(si + 1).every(n => !n.values[i]);
            const h = Math.max(0, y0 - y1 - 2);
            return isTop
              ? <path key={si} d={roundTop(cx - barW / 2, y1, barW, h, Math.min(4, barW / 2, h))} fill={s.color} />
              : <rect key={si} x={cx - barW / 2} y={y1} width={barW} height={h} fill={s.color} />;
          });
          return <g key={k}>
            {segs}
            <text x={cx} y={H - 6} className="axis" textAnchor="middle">{labels[i]}</text>
            <rect x={PL + bw * i} y={PT} width={bw} height={ih} fill="transparent" onPointerEnter={ev => tip.show(ev, body(i, k))} onClick={ev => tip.show(ev, body(i, k))} />
          </g>;
        })}
        <line x1={PL} x2={W - PR} y1={PT + ih} y2={PT + ih} className="baseline" />
      </svg>
      {tip.el}
    </div>
  );
}

function LineChart({ keys, values, yMin, yMax, color, fmt, band, yTicks }: {
  keys: string[]; values: (number | null)[]; yMin: number; yMax: number; color: string; fmt: (v: number) => string; band?: [number, number]; yTicks?: number[];
}) {
  const tip = useTip();
  const iw = W - PL - PR, ih = H - PT - PB;
  const x = (i: number) => PL + (keys.length === 1 ? iw / 2 : (i / (keys.length - 1)) * iw);
  const y = (v: number) => PT + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const labels = xLabels(keys);
  let d = '';
  values.forEach((v, i) => { if (v == null) return; d += (d && values[i - 1] != null ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); });
  const ticks = yTicks || [yMin, (yMin + yMax) / 2, yMax];
  const body = (i: number, k: string) => <><b>{fmtDay(k)}</b><div>{values[i] == null ? 'No data' : fmt(values[i]!)}</div></>;
  return (
    <div className="chart" ref={tip.ref} onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {band && <rect x={PL} width={iw} y={y(band[1])} height={y(band[0]) - y(band[1])} className="band" />}
        {ticks.map(t => <g key={t}><line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} className="grid" /><text x={PL - 5} y={y(t) + 3} className="axis" textAnchor="end">{fmt(t)}</text></g>)}
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {values.map((v, i) => v == null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />)}
        {keys.map((k, i) => <g key={k}>
          <text x={x(i)} y={H - 6} className="axis" textAnchor="middle">{labels[i]}</text>
          <rect x={x(i) - iw / keys.length / 2} y={PT} width={iw / keys.length} height={ih} fill="transparent" onPointerEnter={ev => tip.show(ev, body(i, k))} onClick={ev => tip.show(ev, body(i, k))} />
        </g>)}
      </svg>
      {tip.el}
    </div>
  );
}

function Heatmap({ rows }: { rows: { label: string; counts: number[] }[] }) {
  const tip = useTip();
  const max = Math.max(1, ...rows.flatMap(r => r.counts));
  const hourLbl = (h: number) => h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`;
  return (
    <div className="chart heat" ref={tip.ref} onPointerLeave={tip.hide}>
      <div className="heat-grid" style={{ gridTemplateColumns: `64px repeat(24, 1fr)` }}>
        {rows.map(r => <React.Fragment key={r.label}>
          <div className="heat-row-label">{r.label}</div>
          {r.counts.map((c, h) => {
            const body = <><b>{r.label} · {hourLbl(h)}–{hourLbl((h + 1) % 24)}</b><div>{c} times</div></>;
            return <div key={h} className="heat-cell" style={{ ['--a' as any]: c ? 0.15 + 0.85 * (c / max) : 0 }} onPointerEnter={ev => tip.show(ev, body)} onClick={ev => tip.show(ev, body)} />;
          })}
        </React.Fragment>)}
        <div />
        {Array.from({ length: 24 }, (_, h) => <div key={h} className="heat-x">{h % 6 === 0 ? hourLbl(h) : ''}</div>)}
      </div>
      {tip.el}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'good' | 'bad' }) {
  return <div className={'stat' + (tone ? ' ' + tone : '')}><span className="stat-l">{label}</span><span className="stat-v">{value}</span>{sub && <span className="stat-s">{sub}</span>}</div>;
}

// ---------- insights ----------
function InsightsScreen({ store, dogFilter, openVet }: { store: Store; dogFilter: string; openVet: () => void }) {
  const [dogName, setDogName] = useState(dogFilter !== 'all' ? dogFilter : store.dogs[0]?.name || '');
  useEffect(() => { if (dogFilter !== 'all') setDogName(dogFilter); }, [dogFilter]);
  const [range, setRange] = useState<number>(14);
  const dog = store.dogs.find(d => d.name === dogName);
  const today = dayKey(new Date());
  const mine = store.entries.filter(e => e.dog === dogName);
  const firstKey = mine.length ? dayKey(mine[mine.length - 1].timestamp) : today;
  const span = range === 0 ? Math.max(1, Math.round((fromDayKey(today).getTime() - fromDayKey(firstKey).getTime()) / 86400000) + 1) : range;
  const keys = Array.from({ length: span }, (_, i) => addDays(today, i - span + 1));
  const startTs = fromDayKey(keys[0]).getTime();
  const inRange = mine.filter(e => ts(e) >= startTs);
  const stats = dayStats(inRange, keys);
  const nDays = Math.max(1, stats.filter(s => s.pee + s.poop + s.accident + s.meal > 0).length);
  const sum = (f: (s: DayStats) => number) => stats.reduce((a, s) => a + f(s), 0);
  const elim = sum(s => s.pee + s.poop + s.accident);
  const outsideRate = elim ? (sum(s => s.pee + s.poop) / elim) : NaN;
  const scores = stats.flatMap(s => s.poopScores);
  const hours = (pred: (e: Entry) => boolean) => { const c = Array(24).fill(0); inRange.filter(pred).forEach(e => c[new Date(e.timestamp).getHours()]++); return c; };
  const gaps = gapsPerDay(inRange.filter(isPeeEvent), keys);
  const mealToPoop = afterMeal(inRange, isPoopEvent, 240);
  const mealToPee = afterMeal(inRange, isPeeEvent, 120);
  const peakPee = hours(isPeeEvent).map((c, h) => ({ c, h })).sort((a, b) => b.c - a.c).filter(x => x.c > 0).slice(0, 4).sort((a, b) => a.h - b.h);
  const accLocs = Object.entries(inRange.filter(e => e.type === 'accident').reduce((m, e) => { const k = e.location || 'Unknown'; m[k] = (m[k] || 0) + 1; return m; }, {} as Record<string, number>)).sort((a, b) => b[1] - a[1]);
  const weights = mine.filter(e => e.type === 'weight' && e.amount).sort((a, b) => ts(a) - ts(b));
  const half = Math.floor(stats.length / 2);
  const accA = stats.slice(0, half).reduce((a, s) => a + s.accident, 0);
  const accB = stats.slice(half).reduce((a, s) => a + s.accident, 0);
  const stretches = sleepStretches(inRange);
  const sleepByDay = keys.map(k => { const s = stretches.filter(x => dayKey(new Date(x.end)) === k); return s.length ? Math.max(...s.map(x => (x.end - x.start) / 3600000)) : null; });
  const hourLbl = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });

  if (!dog) return <div className="screen"><div className="card">Add a dog on the Pack tab first.</div></div>;

  return (
    <div className="screen">
      <div className="filters">
        {store.dogs.length > 1 && <Chips options={store.dogs.map(d => d.name)} value={dogName} onChange={v => v && setDogName(v)} render={n => <><Avatar dog={store.dogs.find(d => d.name === n)} size={22} /> {n}</>} />}
        <Chips options={[7, 14, 30, 90, 0]} value={range} onChange={v => v !== '' && setRange(v)} render={n => n === 0 ? 'All' : `${n}d`} />
      </div>

      <section className="stats">
        <Stat label="Pees / day" value={(sum(s => s.pee) / nDays).toFixed(1)} />
        <Stat label="Poops / day" value={(sum(s => s.poop) / nDays).toFixed(1)} />
        <Stat label="Accidents" value={sum(s => s.accident)} sub={stats.length >= 4 && (accA + accB) > 0 ? (accB < accA ? 'trending down' : accB > accA ? 'trending up' : 'flat') : undefined} tone={accB < accA ? 'good' : accB > accA ? 'bad' : undefined} />
        <Stat label="Went outside" value={isNaN(outsideRate) ? '—' : `${Math.round(outsideRate * 100)}%`} sub="of pees + poops" />
        <Stat label="Avg poop score" value={scores.length ? mean(scores).toFixed(1) : '—'} sub="2 is ideal" tone={scores.length && mean(scores) > 3.2 ? 'bad' : undefined} />
        <Stat label="Vomits" value={sum(s => s.vomit)} tone={sum(s => s.vomit) ? 'bad' : undefined} sub={sum(s => s.vomit) ? 'see vet report' : 'none'} />
      </section>

      <ChartCard title="Potty trips per day" sub={<Legend items={[{ label: 'Pee', color: SERIES.pee }, { label: 'Poop', color: SERIES.poop }, { label: 'Accident', color: SERIES.accident }]} />}
        table={{ head: ['Day', 'Pee', 'Poop', 'Accident', 'Vomit'], rows: stats.map(s => [fmtDay(s.key), s.pee, s.poop, s.accident, s.vomit]) }}>
        <StackedBars keys={keys} series={[
          { label: 'Pee', color: SERIES.pee, values: stats.map(s => s.pee) },
          { label: 'Poop', color: SERIES.poop, values: stats.map(s => s.poop) },
          { label: 'Accident', color: SERIES.accident, values: stats.map(s => s.accident) },
        ]} />
      </ChartCard>

      <ChartCard title="Time of day" sub={peakPee.length ? <>Pees cluster around {peakPee.map(p => hourLbl(p.h)).join(', ')}</> : 'Darker means more often'}
        table={{ head: ['Hour', 'Pee', 'Poop', 'Accident', 'Vomit', 'Meal'], rows: Array.from({ length: 24 }, (_, h) => [hourLbl(h), hours(isPeeEvent)[h], hours(isPoopEvent)[h], hours(e => e.type === 'accident')[h], hours(e => e.type === 'vomit')[h], hours(e => e.type === 'meal')[h]]) }}>
        <Heatmap rows={[
          { label: 'Pee', counts: hours(isPeeEvent) },
          { label: 'Poop', counts: hours(isPoopEvent) },
          { label: 'Accident', counts: hours(e => e.type === 'accident') },
          { label: 'Vomit', counts: hours(e => e.type === 'vomit') },
          { label: 'Meal', counts: hours(e => e.type === 'meal') },
        ]} />
      </ChartCard>

      <ChartCard title="Longest hold between pees" sub={<>Growing means better bladder control. Median gap: {(() => { const m = median(gaps.map(g => g.median).filter((v): v is number => v != null)); return isNaN(m) ? '—' : fmtDur(m * 60000); })()}</>}
        table={{ head: ['Day', 'Longest', 'Median'], rows: gaps.map(g => [fmtDay(g.key), g.longest == null ? '—' : fmtDur(g.longest * 60000), g.median == null ? '—' : fmtDur(g.median * 60000)]) }}>
        <LineChart keys={keys} values={gaps.map(g => g.longest == null ? null : g.longest / 60)} yMin={0}
          yMax={Math.max(4, Math.ceil(Math.max(0, ...gaps.map(g => (g.longest || 0) / 60))))} color="var(--s1)" fmt={v => `${Math.round(v * 10) / 10}h`} />
      </ChartCard>

      <ChartCard title="Poop consistency" sub="Daily average, 1 hard to 5 watery. Shaded band is healthy."
        table={{ head: ['Day', 'Avg score', 'Poops scored'], rows: stats.map(s => [fmtDay(s.key), s.poopScores.length ? mean(s.poopScores).toFixed(1) : '—', s.poopScores.length]) }}>
        <LineChart keys={keys} values={stats.map(s => s.poopScores.length ? mean(s.poopScores) : null)} yMin={1} yMax={5} yTicks={[1, 2, 3, 4, 5]} band={[1.6, 3]} color="var(--s2)" fmt={v => v.toFixed(v % 1 ? 1 : 0)} />
      </ChartCard>

      {stretches.length > 0 && (
        <ChartCard title="Longest sleep stretch" sub="From Sleep → Woke up taps. Overnight stretches usually grow as she gets older."
          table={{ head: ['Day', 'Longest'], rows: keys.map((k, i) => [fmtDay(k), sleepByDay[i] == null ? '—' : fmtDur(sleepByDay[i]! * 3600000)]) }}>
          <LineChart keys={keys} values={sleepByDay} yMin={0} yMax={Math.max(4, Math.ceil(Math.max(0, ...sleepByDay.map(v => v || 0))))} color="var(--s3)" fmt={v => `${Math.round(v * 10) / 10}h`} />
        </ChartCard>
      )}

      <ChartCard title="Active minutes" sub={`${sum(s => s.walks)} walks in this range`}
        table={{ head: ['Day', 'Minutes', 'Walks'], rows: stats.map(s => [fmtDay(s.key), s.activityMin, s.walks]) }}>
        <StackedBars keys={keys} series={[{ label: 'Minutes', color: 'var(--s1)', values: stats.map(s => s.activityMin) }]} />
      </ChartCard>

      <section className="card">
        <h3>Patterns</h3>
        <ul className="patterns">
          <li>Pee after eating: {mealToPee.length ? <b>about {Math.round(median(mealToPee))} min</b> : 'not enough data yet'}.</li>
          <li>Poop after eating: {mealToPoop.length ? <b>about {Math.round(median(mealToPoop))} min</b> : 'not enough data yet'}{mealToPoop.length ? ', so plan a trip outside around then.' : '.'}</li>
          <li>Potty timer: every <b>{fmtDur(pottyIntervalMin(dog).min * 60000)}</b> ({pottyIntervalMin(dog).source}).</li>
          {accLocs.length > 0 && <li>Accident spots: {accLocs.map(([k, v]) => `${k} (${v})`).join(', ')}.</li>}
          <li>Meals eaten fully: {(() => { const m = inRange.filter(e => e.type === 'meal' && e.level); return m.length ? <b>{Math.round(100 * m.filter(e => e.level === 'All').length / m.length)}%</b> : '—'; })()}</li>
        </ul>
      </section>

      {weights.length > 0 && (
        <ChartCard title="Weight" sub={`Latest ${weights[weights.length - 1].amount} lb on ${fmtDay(dayKey(weights[weights.length - 1].timestamp))}`}
          table={{ head: ['Day', 'lb'], rows: weights.map(w => [fmtDay(dayKey(w.timestamp)), w.amount]) }}>
          <LineChart keys={weights.map(w => dayKey(w.timestamp))} values={weights.map(w => Number(w.amount))}
            yMin={Math.floor(Math.min(...weights.map(w => Number(w.amount))) - 1)} yMax={Math.ceil(Math.max(...weights.map(w => Number(w.amount))) + 1)} color="var(--s1)" fmt={v => `${Math.round(v * 10) / 10}`} />
        </ChartCard>
      )}
      <button className="btn ghost wide" onClick={openVet}>🩺 Vet report</button>
    </div>
  );
}

// ---------- history ----------
function toCSV(entries: Entry[], comments: Comment[]) {
  const cols = ['timestamp', 'dog', 'type', 'detail', 'consistency', 'location', 'amount', 'level', 'duration_min', 'flags', 'notes', 'logged_by'] as const;
  const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [[...cols, 'photo', 'follow_ups'].join(','), ...entries.map(e => [
    ...cols.map(c => c === 'timestamp' ? esc(new Date(e.timestamp).toLocaleString()) : esc((e as any)[c])),
    esc(e.photo && !e.photo.startsWith('data:') ? `https://drive.google.com/file/d/${e.photo}/view` : ''),
    esc(comments.filter(c => c.entry_id === e.id).map(c => `${c.author}: ${c.text}`).join(' | ')),
  ].join(','))].join('\n');
}

function HistoryScreen({ store, dogFilter, openDetail }: { store: Store; dogFilter: string; openDetail: (e: Entry) => void }) {
  const [types, setTypes] = useState<EntryType[]>([]);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(150);
  const counts = useMemo(() => { const m: Record<string, string> = {}; store.comments.forEach(c => { m[c.entry_id] = (m[c.entry_id] || '') + ' ' + c.text; }); return m; }, [store.comments]);
  const list = store.entries.filter(e =>
    (dogFilter === 'all' || e.dog === dogFilter) &&
    (!types.length || types.includes(e.type)) &&
    (!q || `${describe(e)} ${e.notes} ${e.logged_by} ${e.flags} ${e.dog} ${counts[e.id] || ''}`.toLowerCase().includes(q.toLowerCase())));
  const shown = list.slice(0, limit);
  const groups: { key: string; items: Entry[] }[] = [];
  shown.forEach(e => { const k = dayKey(e.timestamp); const g = groups[groups.length - 1]; if (g && g.key === k) g.items.push(e); else groups.push({ key: k, items: [e] }); });
  const nComments = (id: string) => store.comments.filter(c => c.entry_id === id).length;
  const download = () => {
    const blob = new Blob([toCSV(list, store.comments)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pup-log-${dayKey(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const usedTypes = ALL_TYPES.filter(t => store.entries.some(e => e.type === t));
  return (
    <div className="screen">
      <div className="filters">
        <input className="input search" placeholder="Search notes, follow-ups, places, who…" value={q} onChange={e => setQ(e.target.value)} />
        <Chips scroll options={usedTypes} value={types} multi onChange={setTypes} render={t => <>{TYPE_INFO[t as EntryType].icon} {TYPE_INFO[t as EntryType].label}</>} />
        <div className="row-between"><span className="muted small">{list.length} entries</span><button className="chip" onClick={download}>Export CSV</button></div>
      </div>
      {groups.map(g => (
        <section className="card list" key={g.key}>
          <h3 className="list-day">{fmtDay(g.key)} <span className="muted small">{g.items.length}</span></h3>
          {g.items.map(e => <EntryRow key={e.id} e={e} dog={store.dogs.find(d => d.name === e.dog)} showDog={dogFilter === 'all' && store.dogs.length > 1} types={store.types} commentCount={nComments(e.id)} onTap={() => openDetail(e)} />)}
        </section>
      ))}
      {list.length > limit && <button className="btn ghost wide" onClick={() => setLimit(limit + 300)}>Show more</button>}
      {!list.length && <div className="card empty">No entries match.</div>}
    </div>
  );
}

// ---------- pack (dogs + settings) ----------
const DOG_FIELDS: { key: keyof Dog; label: string; type?: string; placeholder?: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'birthday', label: 'Birthday', type: 'date' },
  { key: 'breed', label: 'Breed' },
  { key: 'sex', label: 'Sex', placeholder: 'Female / Male' },
  { key: 'weight_lbs', label: 'Weight (lb)', type: 'number' },
  { key: 'food', label: 'Food', placeholder: 'Brand / kind' },
  { key: 'meal_amount', label: 'Usual meal amount', placeholder: 'e.g. 1/4 cup' },
  { key: 'meals_per_day', label: 'Meals per day', type: 'number' },
  { key: 'potty_interval_min', label: 'Potty interval (minutes)', type: 'number', placeholder: 'Blank = age in months + 1 hours' },
  { key: 'meds', label: 'Recurring meds', placeholder: 'NexGard:30; Heartgard Plus:30' },
  { key: 'vet', label: 'Vet', placeholder: 'Name, phone' },
  { key: 'notes', label: 'Notes' },
];

function DogSheet({ dog, store, onSave, onClose }: { dog: Dog; store: Store; onSave: (d: Dog) => Promise<void>; onClose: () => void }) {
  const [d, setD] = useState<Dog>(dog);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const colors = ['#c2652a', '#3a6fb0', '#1f8a5b', '#8a4fc7', '#b8336a', '#6b6b6b'];
  return (
    <Sheet title={dog.name ? `Edit ${dog.name}` : 'Add a dog'} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!d.name.trim() || busy} onClick={async () => { setBusy(true); setErr(''); try { await onSave({ ...d, name: d.name.trim() }); onClose(); } catch (e: any) { setErr(e?.code === 'offline' ? 'You look offline. Try again when connected.' : e?.code === 'dog_exists' ? `There's already a dog named ${d.name.trim()}. Pick another name, or close this and tap that dog to edit it.` : e?.code === 'dog_missing' ? 'This dog was renamed or removed on another phone. Close this and tap Sync.' : 'Could not save. ' + (e?.message || '')); setBusy(false); } }}>{busy ? 'Saving…' : 'Save'}</button>}>
      <Field label="Photo"><div className="dog-photo-row"><Avatar dog={d} size={72} /><PhotoPicker value={d.photo} onChange={id => setD({ ...d, photo: id })} upload={store.uploadPhoto} label="Choose photo" /></div></Field>
      {DOG_FIELDS.map(f => (
        <Field key={f.key} label={f.label}>
          <input className="input" type={f.type || 'text'} placeholder={f.placeholder} value={d[f.key] || ''} onChange={ev => setD({ ...d, [f.key]: ev.target.value })} />
        </Field>
      ))}
      <Field label="Color"><div className="chips">{colors.map(c => <button key={c} className={'swatch' + (d.color === c ? ' on' : '')} style={{ background: c }} onClick={() => setD({ ...d, color: c })} aria-label={c} />)}</div></Field>
      {err && <div className="error">{err}</div>}
    </Sheet>
  );
}

function TypesSheet({ store, onClose }: { store: Store; onClose: () => void }) {
  const list = store.types;
  const [label, setLabel] = useState('');
  const [emoji, setEmoji] = useState('⭐');
  const [cat, setCat] = useState('Care');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async (next: CustomType[]) => {
    setBusy(true); setErr('');
    let ok = true;
    try { await store.saveTypes(next); } catch { ok = false; setErr('Could not save. Check your connection.'); }
    setBusy(false);
    return ok;
  };
  return (
    <Sheet title="Your own buttons" onClose={onClose}>
      <p className="muted small">Add anything you track that isn't built in, like "Bully stick", "Crate time" or "Ear drops". It shows up on the Log screen and saves in one tap.</p>
      {list.map(t => (
        <div key={t.label} className="kv"><span>{t.emoji} {t.label} <span className="muted small">· {t.category}</span></span>
          <button className="link-btn danger-text" disabled={busy} onClick={() => save(list.filter(x => x.label !== t.label))}>Remove</button></div>
      ))}
      <Field label="Name"><input className="input" value={label} placeholder="e.g. Crate time" onChange={e => setLabel(e.target.value)} /></Field>
      <Field label="Emoji"><Chips scroll options={['⭐', '🥩', '🧸', '🚗', '🏠', '👂', '👁️', '🧴', '🐕', '🎉', '🔔', '📦']} value={emoji} onChange={v => v && setEmoji(v)} /></Field>
      <Field label="Section"><Chips options={CATEGORIES} value={cat} onChange={v => v && setCat(v)} /></Field>
      {err && <div className="error">{err}</div>}
      <button className="btn primary wide" disabled={!label.trim() || busy || list.some(t => t.label === label.trim())} onClick={async () => { if (await save([...list, { label: label.trim(), emoji, category: cat }])) setLabel(''); }}>Add button</button>
    </Sheet>
  );
}

function PackScreen({ store, me, setMe, cfg, signOut, theme, setTheme, openTypes }: { store: Store; me: string; setMe: (m: string) => void; cfg: Config; signOut: () => void; theme: string; setTheme: (t: string) => void; openTypes: () => void }) {
  const [editing, setEditing] = useState<Dog | null>(null);
  const [peopleText, setPeopleText] = useState(store.people.join(', '));
  const [copied, setCopied] = useState(false);
  useEffect(() => setPeopleText(store.people.join(', ')), [store.people.join(',')]);
  const joinLink = cfg.demo ? '' : `${location.origin}${location.pathname}#join=${encodeURIComponent(btoa(JSON.stringify({ u: cfg.url, p: cfg.pin })))}`;
  const share = async () => {
    if (await shareOrCopy('Pup Log', 'Tap to open our dog tracker', joinLink) === 'copied') { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };
  const blankDog: Dog = { name: '', birthday: '', breed: '', sex: '', color: '#1f8a5b', weight_lbs: '', food: '', meal_amount: '', meals_per_day: '', potty_interval_min: '', meds: '', vet: '', notes: '', photo: '' };
  return (
    <div className="screen">
      <h2 className="section-title">The pack</h2>
      {store.dogs.map(d => (
        <button key={d.name} className="card dog-card" onClick={() => setEditing({ ...blankDog, ...d })}>
          <Avatar dog={d} size={52} />
          <span className="entry-main">
            <span className="entry-title">{d.name}</span>
            <span className="entry-sub">{[ageLabel(d), d.breed, d.weight_lbs && `${d.weight_lbs} lb`].filter(Boolean).join(' · ') || 'Tap to add a photo and details'}</span>
            <span className="entry-sub">{parseMeds(d).map(m => `${m.name} every ${m.every}d`).join(' · ')}</span>
          </span>
          <span className="muted">Edit</span>
        </button>
      ))}
      <button className="btn ghost wide" onClick={() => setEditing(blankDog)}>+ Add a dog</button>

      <h2 className="section-title">Buttons</h2>
      <section className="card">
        <div className="kv"><span>Your own buttons</span><b>{store.types.length}</b></div>
        <button className="btn ghost" style={{ marginTop: 10 }} onClick={openTypes}>Manage buttons</button>
      </section>

      <h2 className="section-title">This phone</h2>
      <section className="card">
        <Field label="Who's using this phone?"><Chips options={store.people} value={me} onChange={v => v && setMe(v)} /></Field>
        <Field label="Theme"><Chips options={['auto', 'light', 'dark']} value={theme} onChange={v => v && setTheme(v)} render={t => t[0].toUpperCase() + t.slice(1)} /></Field>
      </section>

      <h2 className="section-title">People</h2>
      <section className="card">
        <Field label="Names, comma-separated"><input className="input" value={peopleText} onChange={e => setPeopleText(e.target.value)} /></Field>
        <button className="btn ghost" onClick={() => store.savePeople(peopleText.split(',').map(s => s.trim()).filter(Boolean)).catch(() => alertSafe('Could not save people. Check your connection.'))}>Save people</button>
      </section>

      <h2 className="section-title">Sync</h2>
      <section className="card">
        <div className="kv"><span>Status</span><b>{statusLabel(store.status, store.pending)}</b></div>
        <div className="kv"><span>Last synced</span><b>{store.lastSync ? fmtTime(new Date(store.lastSync)) : '—'}</b></div>
        <div className="kv"><span>Entries</span><b>{store.entries.length}</b></div>
        <div className="btn-row">
          <button className="btn ghost" onClick={() => store.refresh()}>Sync now</button>
          {store.sheetUrl && <a className="btn ghost" href={store.sheetUrl} target="_blank" rel="noreferrer">Open Google Sheet</a>}
        </div>
        {!cfg.demo && <>
          <p className="muted small">Send Cass this link once. Opening it connects her phone; no login after that.</p>
          <button className="btn primary wide" onClick={share}>{copied ? 'Link copied' : 'Share setup link'}</button>
        </>}
        {cfg.demo && <p className="muted small">You're in demo mode. Entries stay on this phone only.</p>}
        <button className="link-btn danger-text" onClick={signOut}>{cfg.demo ? 'Leave demo' : 'Disconnect this phone'}</button>
      </section>

      {editing && <DogSheet dog={editing} store={store} onClose={() => setEditing(null)} onSave={d => store.saveDog(d, editing.name ? editing : undefined)} />}
    </div>
  );
}
function alertSafe(msg: string) { try { window.alert(msg); } catch { /* ignore */ } }
function statusLabel(s: SyncStatus, pending: number) {
  if (s === 'syncing') return 'Syncing…';
  if (s === 'offline') return pending ? `Offline · ${pending} waiting to save` : 'Offline';
  if (s === 'bad_pin') return 'PIN changed. Reconnect.';
  if (s === 'error') return pending ? `Error · ${pending} waiting` : 'Error, will retry';
  return pending ? `${pending} waiting` : 'Up to date';
}

// ---------- setup ----------
function SetupScreen({ onDone }: { onDone: (c: Config) => void }) {
  const [url, setUrl] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const connect = async () => {
    setBusy(true); setErr('');
    try {
      await new RemoteBackend(url.trim(), pin.trim()).call('bootstrap');
      onDone({ url: url.trim(), pin: pin.trim() });
    } catch (e: any) {
      setErr(e?.code === 'bad_pin' ? 'That PIN does not match the Settings tab.' : e?.code === 'offline' ? 'Could not reach that URL. Check it is the web app URL ending in /exec.' : 'Something went wrong: ' + (e?.code || ''));
    }
    setBusy(false);
  };
  return (
    <div className="setup">
      <div className="setup-card">
        <div className="logo">🐾</div>
        <h1>Pup Log</h1>
        <p className="muted">Shared tracker for the pack. Connect it to your Google Sheet once and you're set.</p>
        <Field label="Web app URL"><input className="input" placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={e => setUrl(e.target.value)} /></Field>
        <Field label="PIN"><input className="input" inputMode="numeric" value={pin} onChange={e => setPin(e.target.value)} /></Field>
        {err && <div className="error">{err}</div>}
        <button className="btn primary wide" disabled={!url || !pin || busy} onClick={connect}>{busy ? 'Connecting…' : 'Connect'}</button>
        <button className="btn ghost wide" onClick={() => onDone({ url: '', pin: '', demo: true })}>Try it with sample data</button>
      </div>
    </div>
  );
}

function WhoScreen({ people, onPick }: { people: string[]; onPick: (p: string) => void }) {
  return (
    <div className="setup"><div className="setup-card">
      <div className="logo">👋</div>
      <h1>Who's this?</h1>
      <p className="muted">Entries from this phone get your name. You can change it later on the Pack tab.</p>
      <div className="who">{people.map(p => <button key={p} className="btn primary wide" onClick={() => onPick(p)}>{p}</button>)}</div>
    </div></div>
  );
}

// ---------- main app ----------
function Main({ cfg, signOut }: { cfg: Config; signOut: () => void }) {
  const store = useStore(cfg);
  const [tab, setTab] = useState<'today' | 'insights' | 'history' | 'pack'>('today');
  const [dogFilter, setDogFilter] = useState<string>(() => lsGet('pup.dogFilter') || 'all');
  const [me, setMeState] = useState<string>(() => lsGet('pup.me') || '');
  const [theme, setThemeState] = useState<string>(() => lsGet('pup.theme') || 'auto');
  const [form, setForm] = useState<{ entry: Entry; dogs?: string[]; isNew: boolean } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [who, setWho] = useState<Button | null>(null);
  const [vet, setVet] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [logToast, setLogToast] = useState<{ ids: string[]; chips?: ChipKey; key: number } | null>(null);
  const [msg, setMsg] = useState('');

  const setMe = (m: string) => { setMeState(m); lsSet('pup.me', m); };
  const setTheme = (t: string) => { setThemeState(t); lsSet('pup.theme', t); };
  useEffect(() => { lsSet('pup.dogFilter', dogFilter); }, [dogFilter]);
  useEffect(() => { if (store.loaded && isDemoLink() && store.people[0] && !store.people.includes(me)) setMeState(store.people[0]); }, [me, store.loaded, store.people]);
  useEffect(() => { if (dogFilter !== 'all' && store.dogs.length && !store.dogs.some(d => d.name === dogFilter)) setDogFilter('all'); }, [store.dogs]);
  useEffect(() => {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  if (store.status === 'bad_pin' && !store.demo) {
    return <div className="setup"><div className="setup-card"><div className="logo">🔒</div><h1>PIN changed</h1><p className="muted">The PIN on the Settings tab no longer matches. Reconnect with the new one, or open a fresh setup link.</p><button className="btn primary wide" onClick={signOut}>Reconnect</button></div></div>;
  }
  // A visitor on a demo link is not asked who they are: they get the first name for this visit, unsaved.
  if (!me && store.loaded && !isDemoLink()) return <WhoScreen people={store.people} onPick={setMe} />;

  // Sleep and Woke up share one quick button that flips with the dog's state.
  const resolve = (b: Button, dog: string): Button => {
    if (b.key !== 'sleepwake') return b;
    const st = sleepState(store.entries.filter(e => e.dog === dog));
    return BUTTONS.find(x => x.key === (st?.asleep ? 'wake' : 'sleep'))!;
  };
  const singleDog = dogFilter !== 'all' ? dogFilter : store.dogs.length === 1 ? store.dogs[0].name : null;
  const sleepWakeBtn: Button = singleDog ? { ...resolve({ key: 'sleepwake' } as Button, singleDog), key: 'sleepwake' }
    : { key: 'sleepwake', label: 'Sleep / wake', icon: '😴', preset: { type: 'sleep' }, instant: true, category: 'Rest & play' };
  const quick = QUICK_KEYS.map(k => k === 'sleepwake' ? sleepWakeBtn : BUTTONS.find(b => b.key === k)!);

  const logFor = (b: Button, dogs: string[]) => {
    const first = resolve(b, dogs[0]);
    if (!first.instant) {
      setForm({ entry: blankEntry({ logged_by: me, ...first.preset }), dogs, isNew: true });
      return;
    }
    const es = dogs.map(d => {
      const r = resolve(b, d);
      const e = blankEntry({ logged_by: me, dog: d, ...r.preset });
      if (e.type === 'meal') e.detail = mealName(new Date());
      return e;
    });
    store.add(es);
    setLogToast({ ids: es.map(e => e.id), chips: first.chips, key: Date.now() });
  };
  const tap = (b: Button) => {
    setPicker(false);
    if (singleDog) logFor(b, [singleDog]);
    else if (!b.instant) setForm({ entry: blankEntry({ logged_by: me, ...b.preset }), isNew: true });
    else setWho(b);
  };

  const toastEntries = logToast ? logToast.ids.map(id => store.entries.find(e => e.id === id)).filter(Boolean) as Entry[] : [];
  const detail = detailId ? store.entries.find(e => e.id === detailId) : null;
  const saveForm = (es: Entry[]) => {
    if (form?.isNew) { store.add(es); setMsg(`Saved for ${es.map(e => e.dog).join(' & ')}`); }
    else { store.update(es[0], form!.entry); setMsg('Saved'); }
    setForm(null);
  };
  const openVet = () => setVet(true);

  return (
    <div className="app">
      <header className="top">
        <div className="top-row">
          <h1>🐾 Pup Log</h1>
          <button className={'sync s-' + store.status} onClick={() => store.refresh()} title="Sync">
            {store.status === 'syncing' ? 'Syncing' : store.status === 'offline' ? 'Offline' : store.status === 'error' ? 'Retry' : store.pending ? `${store.pending} waiting` : 'Synced'}
          </button>
        </div>
        {store.dogs.length > 1 && (
          <div className="dog-switch">
            {store.dogs.map(d => <button key={d.name} className={dogFilter === d.name ? 'on' : ''} onClick={() => setDogFilter(d.name)}><Avatar dog={d} size={34} /><span>{d.name}</span></button>)}
            <button className={dogFilter === 'all' ? 'on' : ''} onClick={() => setDogFilter('all')}><span className="avatar both" style={{ width: 34, height: 34 }}>🐾</span><span>Both</span></button>
          </div>
        )}
        {store.demo && <div className="demo-banner">Demo mode · sample data on this phone only</div>}
      </header>

      <main>
        {tab === 'today' && <TodayScreen store={store} dogFilter={dogFilter} quick={quick} onQuick={tap} onMore={() => setPicker(true)} openDetail={e => setDetailId(e.id)} openVet={openVet} />}
        {tab === 'insights' && <InsightsScreen store={store} dogFilter={dogFilter} openVet={openVet} />}
        {tab === 'history' && <HistoryScreen store={store} dogFilter={dogFilter} openDetail={e => setDetailId(e.id)} />}
        {tab === 'pack' && <PackScreen store={store} me={me} setMe={setMe} cfg={cfg} signOut={signOut} theme={theme} setTheme={setTheme} openTypes={() => setTypesOpen(true)} />}
      </main>

      <nav className="tabs">
        <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>{Icon.today}<span>Today</span></button>
        <button className={tab === 'insights' ? 'on' : ''} onClick={() => setTab('insights')}>{Icon.insights}<span>Insights</span></button>
        <button className="add" onClick={() => setPicker(true)} aria-label="Log something">{Icon.plus}</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>{Icon.history}<span>History</span></button>
        <button className={tab === 'pack' ? 'on' : ''} onClick={() => setTab('pack')}>{Icon.pack}<span>Pack</span></button>
      </nav>

      {picker && <LogPicker types={store.types} onPick={tap} onClose={() => setPicker(false)} onManage={() => { setPicker(false); setTypesOpen(true); }} />}
      {who && <WhoSheet dogs={store.dogs} label={who.label} onClose={() => setWho(null)} onPick={names => { const b = who; setWho(null); logFor(b, names); }} />}
      {form && <EntrySheet initial={form.entry} initialDogs={form.dogs} isNew={form.isNew} store={store} me={me}
        onSave={saveForm} onClose={() => setForm(null)}
        onDelete={form.isNew ? undefined : () => { store.remove(form.entry.id); setForm(null); setDetailId(null); setMsg('Deleted'); }} />}
      {detail && !form && <DetailSheet entry={detail} store={store} me={me} onClose={() => setDetailId(null)} onEdit={() => setForm({ entry: { ...detail }, isNew: false })} />}
      {vet && <VetSheet store={store} dogFilter={dogFilter} onClose={() => setVet(false)} />}
      {typesOpen && <TypesSheet store={store} onClose={() => setTypesOpen(false)} />}
      {logToast && toastEntries.length > 0 && !form && !who && <LogToast key={logToast.key} entries={toastEntries} chips={logToast.chips}
        onPatch={p => toastEntries.forEach(e => store.update({ ...e, ...p }, e))}
        onDetails={toastEntries.length === 1 ? () => { const e = toastEntries[0]; setLogToast(null); setForm({ entry: { ...e }, isNew: false }); } : undefined}
        onUndo={() => { logToast.ids.forEach(id => store.remove(id)); setLogToast(null); setMsg('Undone'); }}
        onClose={() => setLogToast(null)} />}
      {msg && !logToast && <SimpleToast msg={msg} onClose={() => setMsg('')} />}
    </div>
  );
}

function App() {
  const [cfg, setCfg] = useState<Config | null>(() => isDemoLink() ? { url: '', pin: '', demo: true } : lsGet('pup.config'));
  // A setup link looks like  ...#join=<base64 {u, p}>
  useEffect(() => {
    const m = location.hash.match(/join=([^&]+)/);
    if (m) {
      try {
        const j = JSON.parse(atob(decodeURIComponent(m[1])));
        if (j.u && j.p) { const c = { url: j.u, pin: j.p }; lsSet('pup.config', c); setCfg(c); }
      } catch { /* bad link */ }
      history.replaceState(null, '', location.pathname + location.search);
    }
  }, []);
  const done = (c: Config) => { lsSet('pup.config', c); setCfg(c); };
  const signOut = () => {
    if (cfg?.demo) localStorage.removeItem(DEMO_KEY);
    if (isDemoLink()) {
      // Leaving a demo link goes back to whatever this phone had before: its own connection, or setup.
      history.replaceState(null, '', location.pathname + location.search);
      setCfg(lsGet('pup.config'));
      return;
    }
    localStorage.removeItem('pup.config');
    setCfg(null);
  };
  if (!cfg) return <SetupScreen onDone={done} />;
  return <Main key={cfg.demo ? 'demo' : cfg.url + cfg.pin} cfg={cfg} signOut={signOut} />;
}

createRoot(document.getElementById('root')!).render(<App />);
