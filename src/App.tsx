import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

/* =====================================================================
   Pup Log — a shared tracker for Frankie & Foster.
   Data lives in a Google Sheet; a small Apps Script web app is the API.
   ===================================================================== */

// ---------- types ----------
type EntryType = 'pee' | 'poop' | 'accident' | 'meal' | 'water' | 'treat' | 'activity' | 'sleep' | 'meds' | 'weight' | 'note';
interface Entry {
  id: string; timestamp: string; dog: string; type: EntryType;
  detail: string; consistency: number | ''; location: string; amount: string; level: string;
  duration_min: number | ''; flags: string; notes: string; logged_by: string;
  created_at?: string; updated_at?: string; _pending?: boolean;
}
interface Dog {
  name: string; birthday: string; breed: string; sex: string; color: string; weight_lbs: string;
  food: string; meal_amount: string; meals_per_day: string; potty_interval_min: string; meds: string; vet: string; notes: string;
}
interface Data { dogs: Dog[]; people: string[]; entries: Entry[]; sheetUrl: string; }
type Op = { kind: 'add'; entries: Entry[] } | { kind: 'update'; entry: Entry } | { kind: 'delete'; id: string };
interface Config { url: string; pin: string; demo?: boolean; }

// ---------- constants ----------
const TYPES: { type: EntryType; label: string; icon: string }[] = [
  { type: 'pee', label: 'Pee', icon: '💧' },
  { type: 'poop', label: 'Poop', icon: '💩' },
  { type: 'accident', label: 'Accident', icon: '⚠️' },
  { type: 'meal', label: 'Meal', icon: '🥣' },
  { type: 'water', label: 'Water', icon: '🚰' },
  { type: 'treat', label: 'Treat', icon: '🦴' },
  { type: 'activity', label: 'Activity', icon: '🎾' },
  { type: 'sleep', label: 'Sleep', icon: '💤' },
  { type: 'meds', label: 'Meds', icon: '💊' },
  { type: 'weight', label: 'Weight', icon: '⚖️' },
  { type: 'note', label: 'Note', icon: '📝' },
];
const TYPE_INFO = Object.fromEntries(TYPES.map(t => [t.type, t])) as Record<EntryType, typeof TYPES[number]>;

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
const ATE = ['All', 'Most', 'Half', 'Little', 'None'];
const WATER = ['Sips', 'Drink', 'Big drink'];
const ACTIVITIES = ['Walk', 'Play', 'Training', 'Yard time', 'Park', 'Zoomies'];
const ENERGY = ['Low', 'Medium', 'High', 'Wild'];
const SLEEPS = ['Nap', 'Night', 'Crate'];
const DURATIONS = [5, 10, 15, 20, 30, 45, 60];

// chart colors (validated categorical slots 1, 2, 7)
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
const ts = (e: Entry) => new Date(e.timestamp).getTime();
const lsGet = (k: string) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };
const lsSet = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

const isPeeEvent = (e: Entry) => e.type === 'pee' || (e.type === 'accident' && (e.detail === 'Pee' || e.detail === 'Both'));
const isPoopEvent = (e: Entry) => e.type === 'poop' || (e.type === 'accident' && (e.detail === 'Poop' || e.detail === 'Both'));

function blankEntry(p: Partial<Entry>): Entry {
  return {
    id: uid(), timestamp: new Date().toISOString(), dog: '', type: 'note', detail: '', consistency: '', location: '',
    amount: '', level: '', duration_min: '', flags: '', notes: '', logged_by: '', ...p,
  };
}

function mealName(d: Date) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 10.5) return 'Breakfast';
  if (h < 14.5) return 'Lunch';
  if (h < 20) return 'Dinner';
  return 'Snack';
}

function describe(e: Entry): string {
  const bits: string[] = [];
  switch (e.type) {
    case 'pee': bits.push('Pee'); if (e.location) bits.push(e.location); break;
    case 'poop': {
      bits.push('Poop');
      const c = CONSISTENCY.find(c => c.v === e.consistency);
      if (c) bits.push(`${c.v} ${c.label}`);
      if (e.location) bits.push(e.location);
      break;
    }
    case 'accident': {
      bits.push(`Accident: ${(e.detail || 'pee').toLowerCase()}`);
      if (e.location) bits.push(e.location);
      const c = CONSISTENCY.find(c => c.v === e.consistency);
      if (c) bits.push(c.label);
      break;
    }
    case 'meal': bits.push(e.detail || 'Meal'); if (e.level) bits.push(`ate ${e.level.toLowerCase()}`); if (e.amount) bits.push(e.amount); break;
    case 'water': bits.push('Water'); if (e.level) bits.push(e.level.toLowerCase()); break;
    case 'treat': bits.push(e.detail ? `Treat: ${e.detail}` : 'Treat'); if (e.amount) bits.push(e.amount); break;
    case 'activity': bits.push(e.detail || 'Activity'); if (e.duration_min !== '') bits.push(`${e.duration_min} min`); if (e.level) bits.push(`${e.level.toLowerCase()} energy`); break;
    case 'sleep': bits.push(e.detail || 'Sleep'); if (e.duration_min !== '') bits.push(fmtDur(Number(e.duration_min) * 60000)); break;
    case 'meds': bits.push(e.detail || 'Meds'); if (e.amount) bits.push(e.amount); break;
    case 'weight': bits.push(e.amount ? `${e.amount} lb` : 'Weight'); break;
    case 'note': bits.push('Note'); break;
  }
  return bits.join(' · ');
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
function dogColor(dog?: Dog) { return dog?.color || 'var(--accent)'; }

// ---------- backends ----------
interface Backend { call(action: string, payload?: any): Promise<any>; }

class ApiError extends Error { code: string; constructor(code: string) { super(code); this.code = code; } }

class RemoteBackend implements Backend {
  constructor(private url: string, private pin: string) {}
  async call(action: string, payload: any = {}) {
    let res: Response;
    try {
      res = await fetch(this.url, { method: 'POST', body: JSON.stringify({ action, pin: this.pin, ...payload }), redirect: 'follow' });
    } catch {
      throw new ApiError('offline');
    }
    let json: any;
    try { json = await res.json(); } catch { throw new ApiError('bad_response'); }
    if (!json.ok) throw new ApiError(json.error || 'error');
    return json;
  }
}

const DEMO_KEY = 'pup.demo';
function seedDemo(): Data {
  const dogs: Dog[] = [
    { name: 'Frankie', birthday: dayKey(new Date(Date.now() - 76 * 86400000)), breed: 'Mix', sex: 'Female', color: '#c2652a', weight_lbs: '9', food: 'Puppy kibble + wet', meal_amount: '1/4 cup', meals_per_day: '3', potty_interval_min: '', meds: 'NexGard:30', vet: '', notes: '' },
    { name: 'Foster', birthday: '', breed: '', sex: '', color: '#3a6fb0', weight_lbs: '', food: 'Adult kibble', meal_amount: '1 cup', meals_per_day: '2', potty_interval_min: '300', meds: 'Heartgard Plus:30', vet: '', notes: '' },
  ];
  const entries: Entry[] = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const today = dayKey(new Date());
  for (let i = 13; i >= 0; i--) {
    const k = addDays(today, -i);
    const base = fromDayKey(k).getTime();
    const at = (h: number) => new Date(base + h * 3600000 + Math.floor(rnd() * 20) * 60000);
    const push = (p: Partial<Entry>, d: Date) => { if (d.getTime() < Date.now()) entries.push(blankEntry({ ...p, timestamp: d.toISOString(), logged_by: rnd() > 0.5 ? 'Grant' : 'Cass' })); };
    // Frankie: puppy schedule
    [6.5, 9, 11.5, 14, 16.5, 19, 21.5, 23].forEach(h => push({ dog: 'Frankie', type: 'pee', location: rnd() > 0.2 ? 'Yard' : 'Walk', flags: rnd() > 0.7 ? 'On cue' : '' }, at(h)));
    [7, 12, 18].forEach(h => push({ dog: 'Frankie', type: 'meal', detail: mealName(at(h)), level: rnd() > 0.2 ? 'All' : 'Most', amount: '1/4 cup' }, at(h)));
    [7.6, 12.7, 18.5].forEach(h => push({ dog: 'Frankie', type: 'poop', consistency: rnd() > 0.75 ? 3 : 2, location: 'Yard' }, at(h)));
    if (rnd() > 0.45 + i * -0.01) push({ dog: 'Frankie', type: 'accident', detail: rnd() > 0.8 ? 'Poop' : 'Pee', location: ROOMS[Math.floor(rnd() * 3)], flags: rnd() > 0.5 ? 'Caught in the act' : '' }, at(10 + rnd() * 8));
    push({ dog: 'Frankie', type: 'activity', detail: 'Play', duration_min: 15 + Math.floor(rnd() * 3) * 5, level: ENERGY[1 + Math.floor(rnd() * 3)] }, at(15));
    push({ dog: 'Frankie', type: 'sleep', detail: 'Nap', duration_min: 60 + Math.floor(rnd() * 60) }, at(13));
    push({ dog: 'Frankie', type: 'water', level: 'Drink' }, at(12.2));
    // Foster: adult schedule
    [7, 12.5, 17.5, 22].forEach(h => push({ dog: 'Foster', type: 'pee', location: 'Yard' }, at(h)));
    [7.5, 18].forEach(h => push({ dog: 'Foster', type: 'meal', detail: mealName(at(h)), level: 'All', amount: '1 cup' }, at(h)));
    push({ dog: 'Foster', type: 'poop', consistency: 2, location: 'Walk' }, at(8));
    push({ dog: 'Foster', type: 'activity', detail: 'Walk', duration_min: 30, level: 'Medium' }, at(8));
    if (i % 7 === 3) push({ dog: 'Frankie', type: 'weight', amount: String(8 + (13 - i) * 0.15).slice(0, 4) }, at(9));
  }
  entries.push(blankEntry({ dog: 'Frankie', type: 'meds', detail: 'NexGard', timestamp: new Date(Date.now() - 5 * 86400000).toISOString(), logged_by: 'Grant' }));
  return { dogs, people: ['Grant', 'Cass'], entries, sheetUrl: '' };
}
class DemoBackend implements Backend {
  private load(): Data { return lsGet(DEMO_KEY) || (() => { const d = seedDemo(); lsSet(DEMO_KEY, d); return d; })(); }
  async call(action: string, p: any = {}) {
    await new Promise(r => setTimeout(r, 120));
    const d = this.load();
    const now = new Date().toISOString();
    switch (action) {
      case 'bootstrap': return { ok: true, ...d };
      case 'list': return { ok: true, entries: d.entries };
      case 'add': {
        const have = new Set(d.entries.map(e => e.id));
        (p.entries as Entry[]).forEach(e => { if (!have.has(e.id)) d.entries.push({ ...e, _pending: undefined, created_at: now, updated_at: now }); });
        break;
      }
      case 'update': {
        const i = d.entries.findIndex(e => e.id === p.entry.id);
        const e = { ...p.entry, _pending: undefined, updated_at: now };
        if (i >= 0) d.entries[i] = e; else d.entries.push(e);
        break;
      }
      case 'delete': d.entries = d.entries.filter(e => e.id !== p.id); break;
      case 'saveDog': {
        const i = d.dogs.findIndex(x => x.name === (p.originalName || p.dog.name));
        if (i >= 0) d.dogs[i] = p.dog; else d.dogs.push(p.dog);
        if (p.originalName && p.originalName !== p.dog.name) d.entries.forEach(e => { if (e.dog === p.originalName) e.dog = p.dog.name; });
        lsSet(DEMO_KEY, d);
        return { ok: true, dogs: d.dogs };
      }
      case 'savePeople': d.people = p.people; lsSet(DEMO_KEY, d); return { ok: true, people: d.people };
    }
    lsSet(DEMO_KEY, d);
    return { ok: true };
  }
}

// ---------- store ----------
type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'bad_pin';

function applyOp(list: Entry[], op: Op, pending: boolean): Entry[] {
  if (op.kind === 'add') {
    const ids = new Set(list.map(e => e.id));
    return [...list, ...op.entries.filter(e => !ids.has(e.id)).map(e => ({ ...e, _pending: pending }))];
  }
  if (op.kind === 'update') {
    const found = list.some(e => e.id === op.entry.id);
    return found ? list.map(e => e.id === op.entry.id ? { ...op.entry, _pending: pending } : e) : [...list, { ...op.entry, _pending: pending }];
  }
  return list.filter(e => e.id !== op.id);
}

function useStore(cfg: Config) {
  const key = cfg.demo ? 'demo' : cfg.url.slice(-24);
  const backend = useMemo<Backend>(() => cfg.demo ? new DemoBackend() : new RemoteBackend(cfg.url, cfg.pin), [cfg]);
  const [data, setData] = useState<Data>(() => lsGet(`pup.cache.${key}`) || { dogs: [], people: ['Grant', 'Cass'], entries: [], sheetUrl: '' });
  const [outbox, setOutbox] = useState<Op[]>(() => lsGet(`pup.outbox.${key}`) || []);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [lastSync, setLastSync] = useState<number>(0);
  const [loaded, setLoaded] = useState<boolean>(() => Boolean(lsGet(`pup.cache.${key}`)));
  const outboxRef = useRef(outbox);
  const flushing = useRef(false);
  const booted = useRef(false);

  useEffect(() => { outboxRef.current = outbox; lsSet(`pup.outbox.${key}`, outbox); }, [outbox, key]);
  useEffect(() => { lsSet(`pup.cache.${key}`, data); }, [data, key]);

  const handleErr = (e: any) => {
    const code = e?.code || 'error';
    setStatus(code === 'offline' ? 'offline' : code === 'bad_pin' ? 'bad_pin' : 'error');
  };

  const refresh = useCallback(async () => {
    if (outboxRef.current.length) return; // flush first; refresh follows
    setStatus('syncing');
    try {
      if (!booted.current) {
        const r = await backend.call('bootstrap');
        booted.current = true;
        setData({ dogs: r.dogs || [], people: r.people || ['Grant', 'Cass'], entries: r.entries || [], sheetUrl: r.sheetUrl || '' });
      } else {
        const r = await backend.call('list');
        setData(d => ({ ...d, entries: r.entries || [] }));
      }
      setLoaded(true);
      setLastSync(Date.now());
      setStatus('idle');
    } catch (e) { handleErr(e); }
  }, [backend]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    setStatus('syncing');
    try {
      while (outboxRef.current.length) {
        const op = outboxRef.current[0];
        if (op.kind === 'add') await backend.call('add', { entries: op.entries.map(({ _pending, ...e }) => e) });
        else if (op.kind === 'update') { const { _pending, ...e } = op.entry; await backend.call('update', { entry: e }); }
        else await backend.call('delete', { id: op.id });
        setData(d => ({ ...d, entries: applyOp(d.entries, op, false) }));
        outboxRef.current = outboxRef.current.slice(1);
        setOutbox(outboxRef.current);
      }
      flushing.current = false;
      await refresh();
    } catch (e) {
      flushing.current = false;
      handleErr(e);
    }
  }, [backend, refresh]);

  const queue = useCallback((op: Op) => {
    outboxRef.current = [...outboxRef.current, op];
    setOutbox(outboxRef.current);
    setTimeout(flush, 0);
  }, [flush]);

  // initial load + polling
  useEffect(() => {
    if (outboxRef.current.length) flush(); else refresh();
    const tick = () => { if (document.visibilityState === 'visible') { outboxRef.current.length ? flush() : refresh(); } };
    const iv = setInterval(tick, 45000);
    const onVis = () => tick();
    const onOnline = () => flush();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onOnline); };
  }, [flush, refresh]);

  const entries = useMemo(() => {
    let list = data.entries;
    for (const op of outbox) list = applyOp(list, op, true);
    return [...list].sort((a, b) => ts(b) - ts(a));
  }, [data.entries, outbox]);

  return {
    ...data, entries, status, lastSync, loaded, pending: outbox.length, demo: Boolean(cfg.demo),
    add: (es: Entry[]) => queue({ kind: 'add', entries: es }),
    update: (e: Entry) => queue({ kind: 'update', entry: e }),
    remove: (id: string) => queue({ kind: 'delete', id }),
    refresh: () => (outboxRef.current.length ? flush() : refresh()),
    saveDog: async (dog: Dog, originalName?: string) => {
      const r = await backend.call('saveDog', { dog, originalName });
      setData(d => ({ ...d, dogs: r.dogs, entries: originalName && originalName !== dog.name ? d.entries.map(e => e.dog === originalName ? { ...e, dog: dog.name } : e) : d.entries }));
    },
    savePeople: async (people: string[]) => {
      const r = await backend.call('savePeople', { people });
      setData(d => ({ ...d, people: r.people }));
    },
  };
}
type Store = ReturnType<typeof useStore>;

// ---------- stats ----------
interface DayStats { key: string; pee: number; poop: number; accident: number; meal: number; water: number; activityMin: number; poopScores: number[]; }
function dayStats(entries: Entry[], days: string[]): DayStats[] {
  const map = new Map<string, DayStats>();
  days.forEach(k => map.set(k, { key: k, pee: 0, poop: 0, accident: 0, meal: 0, water: 0, activityMin: 0, poopScores: [] }));
  for (const e of entries) {
    const s = map.get(dayKey(e.timestamp));
    if (!s) continue;
    if (e.type === 'pee') s.pee++;
    else if (e.type === 'poop') s.poop++;
    else if (e.type === 'accident') s.accident++;
    else if (e.type === 'meal') s.meal++;
    else if (e.type === 'water') s.water++;
    else if (e.type === 'activity') s.activityMin += Number(e.duration_min) || 0;
    if ((e.type === 'poop' || e.type === 'accident') && e.consistency !== '') s.poopScores.push(Number(e.consistency));
  }
  return days.map(k => map.get(k)!);
}

function lastOf(entries: Entry[], pred: (e: Entry) => boolean) {
  // entries are sorted newest first; ignore future-dated ones
  const now = Date.now();
  return entries.find(e => pred(e) && ts(e) <= now + 60000);
}

function gapsPerDay(events: Entry[], days: string[]) {
  // longest gap between consecutive pees inside one day (overnight excluded)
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

function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('locked');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('locked'); };
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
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

// ---------- entry form ----------
interface FormProps {
  initial: Entry; isNew: boolean; dogs: Dog[]; people: string[]; me: string; allowBoth: boolean;
  onSave: (entries: Entry[]) => void; onDelete?: () => void; onClose: () => void;
}
function EntrySheet({ initial, isNew, dogs, people, me, allowBoth, onSave, onDelete, onClose }: FormProps) {
  const [e, setE] = useState<Entry>(initial);
  const [dogSel, setDogSel] = useState<string[]>(initial.dog ? [initial.dog] : dogs.length === 1 ? [dogs[0].name] : []);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (p: Partial<Entry>) => setE(x => ({ ...x, ...p }));
  const when = new Date(e.timestamp);
  const dogObj = dogs.find(d => d.name === dogSel[0]);
  const flags = flagList(e.flags);
  const setFlags = (f: string[]) => set({ flags: f.join('|') });
  const meds = dogObj ? parseMeds(dogObj).map(m => m.name) : [];

  const shift = (min: number) => set({ timestamp: new Date(Date.now() - min * 60000).toISOString() });
  const valid = dogSel.length > 0 && (e.type !== 'weight' || e.amount !== '');

  const save = () => {
    if (!valid) return;
    const base = { ...e, logged_by: e.logged_by || me };
    if (base.type === 'meal' && !base.detail) base.detail = mealName(new Date(base.timestamp));
    const out = dogSel.map((d, i) => ({ ...base, dog: d, id: i === 0 ? base.id : uid() }));
    onSave(out);
  };

  const typeSwitch = (t: EntryType) => set({ type: t });

  return (
    <Sheet title={`${TYPE_INFO[e.type].icon} ${isNew ? 'Log' : 'Edit'} ${TYPE_INFO[e.type].label.toLowerCase()}`} onClose={onClose}
      footer={<>
        {!isNew && onDelete && (confirmDel
          ? <button className="btn danger" onClick={onDelete}>Tap again to delete</button>
          : <button className="btn ghost" onClick={() => setConfirmDel(true)}>Delete</button>)}
        <button className="btn primary grow" disabled={!valid} onClick={save}>{isNew ? 'Save' : 'Save changes'}</button>
      </>}>
      <Field label="Dog">
        <div className="chips">
          {dogs.map(d => {
            const on = dogSel.includes(d.name);
            return <button key={d.name} className={'chip' + (on ? ' on' : '')} onClick={() => {
              if (isNew && allowBoth) setDogSel(on ? dogSel.filter(x => x !== d.name) : [...dogSel, d.name]);
              else setDogSel([d.name]);
            }}><DogDot dog={d} /> {d.name}</button>;
          })}
        </div>
        {isNew && allowBoth && dogs.length > 1 && <div className="muted small">Pick more than one to log the same thing for each.</div>}
      </Field>

      <Field label="When">
        <input type="datetime-local" className="input" value={toLocalInput(when)}
          onChange={ev => { const d = new Date(ev.target.value); if (!isNaN(d.getTime())) set({ timestamp: d.toISOString() }); }} />
        <div className="chips">
          {[0, 5, 15, 30, 60].map(m => <button key={m} className="chip" onClick={() => shift(m)}>{m === 0 ? 'Now' : `${m < 60 ? m + 'm' : '1h'} ago`}</button>)}
        </div>
      </Field>

      {(e.type === 'pee' || e.type === 'poop') && (
        <Field label="Where">
          <Chips options={OUTSIDE_SPOTS} value={e.location} onChange={v => set({ location: v })} />
          <button className="link-btn" onClick={() => set({ type: 'accident', detail: e.type === 'pee' ? 'Pee' : 'Poop', location: '' })}>It was an accident inside →</button>
        </Field>
      )}
      {e.type === 'pee' && <Field label="Notes"><Chips options={['On cue']} value={flags} multi onChange={setFlags} /></Field>}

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

      {e.type === 'meal' && <>
        <Field label="Meal"><Chips options={['Breakfast', 'Lunch', 'Dinner', 'Snack']} value={e.detail || mealName(when)} onChange={v => set({ detail: v })} /></Field>
        <Field label="How much she ate"><Chips options={ATE} value={e.level} onChange={v => set({ level: v })} /></Field>
        <Field label="Food and amount">
          <input className="input" placeholder={dogObj?.meal_amount ? `${dogObj.meal_amount} ${dogObj.food}` : 'e.g. 1/4 cup kibble + wet pouch'} value={e.amount} onChange={ev => set({ amount: ev.target.value })} />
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
          <Chips options={DURATIONS} value={e.duration_min === '' ? '' : Number(e.duration_min)} onChange={v => set({ duration_min: v === '' ? '' : v })} />
          <input className="input" type="number" inputMode="numeric" placeholder="Other" value={e.duration_min} onChange={ev => set({ duration_min: ev.target.value === '' ? '' : Number(ev.target.value) })} />
        </Field>
        <Field label="Energy level"><Chips options={ENERGY} value={e.level} onChange={v => set({ level: v })} /></Field>
      </>}

      {e.type === 'sleep' && <>
        <Field label="Kind"><Chips options={SLEEPS} value={e.detail} onChange={v => set({ detail: v })} /></Field>
        <Field label="Minutes">
          <Chips options={[30, 60, 90, 120, 180]} value={e.duration_min === '' ? '' : Number(e.duration_min)} onChange={v => set({ duration_min: v })} />
          <input className="input" type="number" inputMode="numeric" placeholder="Other" value={e.duration_min} onChange={ev => set({ duration_min: ev.target.value === '' ? '' : Number(ev.target.value) })} />
        </Field>
      </>}

      {e.type === 'meds' && <>
        <Field label="Medication">
          {meds.length > 0 && <Chips options={meds} value={e.detail} onChange={v => set({ detail: v })} />}
          <input className="input" placeholder="Name" value={e.detail} onChange={ev => set({ detail: ev.target.value })} />
        </Field>
        <Field label="Dose"><input className="input" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>
      </>}

      {e.type === 'weight' && <Field label="Weight (lb)"><input className="input" type="number" inputMode="decimal" step="0.1" value={e.amount} onChange={ev => set({ amount: ev.target.value })} /></Field>}

      <Field label="Notes"><textarea className="input" rows={2} value={e.notes} onChange={ev => set({ notes: ev.target.value })} placeholder={e.type === 'note' ? 'What happened?' : 'Optional'} /></Field>

      <Field label="Logged by"><Chips options={people} value={e.logged_by || me} onChange={v => set({ logged_by: v || me })} /></Field>

      {!isNew && <div className="muted small">Type: <select className="inline-select" value={e.type} onChange={ev => typeSwitch(ev.target.value as EntryType)}>{TYPES.map(t => <option key={t.type} value={t.type}>{t.label}</option>)}</select></div>}
    </Sheet>
  );
}

// ---------- log picker ----------
function LogPicker({ onPick, onClose }: { onPick: (t: EntryType) => void; onClose: () => void }) {
  return (
    <Sheet title="What happened?" onClose={onClose}>
      <div className="type-grid">
        {TYPES.map(t => <button key={t.type} className={'type-btn t-' + t.type} onClick={() => onPick(t.type)}><span className="type-ico">{t.icon}</span>{t.label}</button>)}
      </div>
    </Sheet>
  );
}

// ---------- entry row ----------
function EntryRow({ e, dog, showDog, onTap }: { e: Entry; dog?: Dog; showDog: boolean; onTap: () => void }) {
  const flags = flagList(e.flags);
  const warn = e.type === 'accident' || (Number(e.consistency) >= 4) || flags.some(f => ['Blood', 'Worms/specks', 'Mucus'].includes(f));
  return (
    <button className={'entry' + (e._pending ? ' pending' : '')} onClick={onTap}>
      <span className={'entry-ico t-' + e.type}>{TYPE_INFO[e.type]?.icon || '•'}</span>
      <span className="entry-main">
        <span className="entry-title">{describe(e)}{warn && <span className="tag warn">check</span>}</span>
        <span className="entry-sub">
          {showDog && <><DogDot dog={dog} size={8} /> {e.dog} · </>}
          {e.logged_by && <>{e.logged_by}</>}
          {flags.length > 0 && <> · {flags.join(', ')}</>}
          {e.notes && <> · “{e.notes}”</>}
          {e._pending && <> · saving…</>}
        </span>
      </span>
      <span className="entry-time">{fmtTime(e.timestamp)}</span>
    </button>
  );
}

// ---------- today ----------
function StatusCard({ dog, entries, onQuick }: { dog: Dog; entries: Entry[]; onQuick: (t: EntryType) => void }) {
  const [, force] = useState(0);
  useEffect(() => { const iv = setInterval(() => force(x => x + 1), 30000); return () => clearInterval(iv); }, []);
  const mine = entries.filter(e => e.dog === dog.name);
  const now = Date.now();
  const lastPee = lastOf(mine, isPeeEvent);
  const lastPoop = lastOf(mine, isPoopEvent);
  const lastMeal = lastOf(mine, e => e.type === 'meal');
  const lastWater = lastOf(mine, e => e.type === 'water');
  const lastAcc = lastOf(mine, e => e.type === 'accident');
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
    const due = last ? ts(last) + m.every * 86400000 : null;
    return { ...m, due };
  });
  const since = (e?: Entry) => e ? <><b>{fmtDur(now - ts(e))}</b><small>{fmtTime(e.timestamp)}</small></> : <><b>—</b><small>none yet</small></>;

  return (
    <section className="card status" style={{ ['--dog' as any]: dogColor(dog) }}>
      <header className="status-head">
        <div><h2><DogDot dog={dog} size={12} /> {dog.name}</h2>{ageLabel(dog) && <span className="muted small">{ageLabel(dog)}</span>}</div>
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
        <div><span className="since-k">🚰 Water</span>{since(lastWater)}</div>
      </div>
      <div className="status-foot">
        <span>{lastAcc ? <>Accident-free for <b>{fmtDur(accFree)}</b></> : <>No accidents logged</>}</span>
        {medsDue.map(m => <span key={m.name} className={m.due && m.due < now ? 'due' : ''}>💊 {m.name}: {m.due ? (m.due < now ? <b>due now</b> : <>due in <b>{fmtDur(m.due - now)}</b></>) : 'no dose logged'}</span>)}
      </div>
      <div className="quick">
        {(['pee', 'poop', 'accident', 'meal', 'water', 'activity'] as EntryType[]).map(t => (
          <button key={t} className={'quick-btn t-' + t} onClick={() => onQuick(t)}><span>{TYPE_INFO[t].icon}</span>{TYPE_INFO[t].label}</button>
        ))}
      </div>
    </section>
  );
}

function TodayScreen({ store, dogFilter, me, openNew, openEdit, instant }: { store: Store; dogFilter: string; me: string; openNew: (p: Partial<Entry>) => void; openEdit: (e: Entry) => void; instant: (p: Partial<Entry>) => void }) {
  const [day, setDay] = useState(dayKey(new Date()));
  const isToday = day === dayKey(new Date());
  const dogs = dogFilter === 'all' ? store.dogs : store.dogs.filter(d => d.name === dogFilter);
  const dayEntries = store.entries.filter(e => dayKey(e.timestamp) === day && (dogFilter === 'all' || e.dog === dogFilter));

  const quick = (dog: Dog, t: EntryType) => (t === 'pee' || t === 'water') ? instant({ type: t, dog: dog.name }) : openNew({ type: t, dog: dog.name, logged_by: me, ...(t === 'meal' ? { detail: mealName(new Date()) } : {}) });

  return (
    <div className="screen">
      {isToday && dogs.map(d => <StatusCard key={d.name} dog={d} entries={store.entries} onQuick={t => quick(d, t)} />)}
      {isToday && dogs.length > 0 && <div className="muted small hint">Pee and Water save in one tap; tap Edit on the pop-up to add details.</div>}
      {!store.loaded && <div className="card muted">Loading…</div>}
      {store.loaded && dogs.length === 0 && <div className="card">No dogs yet. Add one on the Pack tab.</div>}

      <div className="day-nav">
        <button className="icon-btn" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</button>
        <label className="day-label">
          {fmtDay(day)}
          <input type="date" value={day} max={dayKey(new Date())} onChange={ev => ev.target.value && setDay(ev.target.value)} />
        </label>
        <button className="icon-btn" disabled={isToday} onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</button>
        {!isToday && <button className="chip" onClick={() => setDay(dayKey(new Date()))}>Today</button>}
      </div>

      {dogs.map(d => {
        const s = dayStats(dayEntries.filter(e => e.dog === d.name), [day])[0];
        return (
          <div className="count-row" key={d.name}>
            {dogs.length > 1 && <span className="count-dog"><DogDot dog={d} /> {d.name}</span>}
            <span><b>{s.pee}</b> pees</span><span><b>{s.poop}</b> poops</span>
            <span className={s.accident ? 'bad' : ''}><b>{s.accident}</b> accidents</span>
            <span><b>{s.meal}</b> meals</span><span><b>{s.activityMin}</b> active min</span>
          </div>
        );
      })}

      <section className="card list">
        {dayEntries.length === 0 && <div className="empty">Nothing logged {isToday ? 'yet today' : 'this day'}.</div>}
        {dayEntries.map(e => <EntryRow key={e.id} e={e} dog={store.dogs.find(d => d.name === e.dog)} showDog={dogFilter === 'all'} onTap={() => openEdit(e)} />)}
      </section>
    </div>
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

function StackedBars({ keys, series }: { keys: string[]; series: { label: string; color: string; values: number[] }[] }) {
  const tip = useTip();
  const totals = keys.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
  const max = niceMax(Math.max(1, ...totals));
  const iw = W - PL - PR, ih = H - PT - PB;
  const bw = iw / keys.length;
  const barW = Math.max(3, Math.min(26, bw - 4));
  const y = (v: number) => PT + ih - (v / max) * ih;
  const labels = xLabels(keys);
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
            <rect x={PL + bw * i} y={PT} width={bw} height={ih} fill="transparent"
              onPointerEnter={ev => tip.show(ev, <><b>{fmtDay(k)}</b>{series.map(s => <div key={s.label}><i style={{ background: s.color }} />{s.label}: {s.values[i]}</div>)}</>)}
              onClick={ev => tip.show(ev, <><b>{fmtDay(k)}</b>{series.map(s => <div key={s.label}><i style={{ background: s.color }} />{s.label}: {s.values[i]}</div>)}</>)} />
          </g>;
        })}
        <line x1={PL} x2={W - PR} y1={PT + ih} y2={PT + ih} className="baseline" />
      </svg>
      {tip.el}
    </div>
  );
}
function roundTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  r = Math.max(0, Math.min(r, h));
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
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
  return (
    <div className="chart" ref={tip.ref} onPointerLeave={tip.hide}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {band && <rect x={PL} width={iw} y={y(band[1])} height={y(band[0]) - y(band[1])} className="band" />}
        {ticks.map(t => <g key={t}><line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} className="grid" /><text x={PL - 5} y={y(t) + 3} className="axis" textAnchor="end">{fmt(t)}</text></g>)}
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {values.map((v, i) => v == null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />)}
        {keys.map((k, i) => <g key={k}>
          <text x={x(i)} y={H - 6} className="axis" textAnchor="middle">{labels[i]}</text>
          <rect x={x(i) - iw / keys.length / 2} y={PT} width={iw / keys.length} height={ih} fill="transparent"
            onPointerEnter={ev => tip.show(ev, <><b>{fmtDay(k)}</b><div>{values[i] == null ? 'No data' : fmt(values[i]!)}</div></>)}
            onClick={ev => tip.show(ev, <><b>{fmtDay(k)}</b><div>{values[i] == null ? 'No data' : fmt(values[i]!)}</div></>)} />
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
          {r.counts.map((c, h) => <div key={h} className="heat-cell" style={{ ['--a' as any]: c ? 0.15 + 0.85 * (c / max) : 0 }}
            onPointerEnter={ev => tip.show(ev, <><b>{r.label} · {hourLbl(h)}–{hourLbl((h + 1) % 24)}</b><div>{c} times</div></>)}
            onClick={ev => tip.show(ev, <><b>{r.label} · {hourLbl(h)}–{hourLbl((h + 1) % 24)}</b><div>{c} times</div></>)} />)}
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
function InsightsScreen({ store, dogFilter }: { store: Store; dogFilter: string }) {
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
  const activeDays = stats.filter(s => s.pee + s.poop + s.accident + s.meal > 0);
  const nDays = Math.max(1, activeDays.length);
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
  const lvl = ENERGY.map(l => ({ l, n: inRange.filter(e => e.type === 'activity' && e.level === l).length }));
  const accFirstHalf = stats.slice(0, Math.floor(stats.length / 2)).reduce((a, s) => a + s.accident, 0);
  const accSecondHalf = stats.slice(Math.floor(stats.length / 2)).reduce((a, s) => a + s.accident, 0);
  const hourLbl = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });

  if (!dog) return <div className="screen"><div className="card">Add a dog on the Pack tab first.</div></div>;

  return (
    <div className="screen">
      <div className="filters">
        <Chips options={store.dogs.map(d => d.name)} value={dogName} onChange={v => v && setDogName(v)} render={n => <><DogDot dog={store.dogs.find(d => d.name === n)} /> {n}</>} />
        <Chips options={[7, 14, 30, 90, 0]} value={range} onChange={v => v !== '' && setRange(v)} render={n => n === 0 ? 'All' : `${n}d`} />
      </div>

      <section className="stats">
        <Stat label="Pees / day" value={(sum(s => s.pee) / nDays).toFixed(1)} />
        <Stat label="Poops / day" value={(sum(s => s.poop) / nDays).toFixed(1)} />
        <Stat label="Accidents" value={sum(s => s.accident)} sub={stats.length >= 4 && (accFirstHalf + accSecondHalf) > 0 ? (accSecondHalf < accFirstHalf ? 'trending down' : accSecondHalf > accFirstHalf ? 'trending up' : 'flat') : undefined} tone={accSecondHalf < accFirstHalf ? 'good' : accSecondHalf > accFirstHalf ? 'bad' : undefined} />
        <Stat label="Went outside" value={isNaN(outsideRate) ? '—' : `${Math.round(outsideRate * 100)}%`} sub="of pees + poops" />
        <Stat label="Avg poop score" value={scores.length ? mean(scores).toFixed(1) : '—'} sub="2 is ideal" tone={scores.length ? (mean(scores) > 3.2 ? 'bad' : undefined) : undefined} />
        <Stat label="Poop after meals" value={mealToPoop.length ? `${Math.round(median(mealToPoop))} min` : '—'} sub={mealToPoop.length ? `typical, from ${mealToPoop.length} meals` : 'needs more data'} />
      </section>

      <ChartCard title="Potty trips per day" sub={<Legend items={[{ label: 'Pee', color: SERIES.pee }, { label: 'Poop', color: SERIES.poop }, { label: 'Accident', color: SERIES.accident }]} />}
        table={{ head: ['Day', 'Pee', 'Poop', 'Accident'], rows: stats.map(s => [fmtDay(s.key), s.pee, s.poop, s.accident]) }}>
        <StackedBars keys={keys} series={[
          { label: 'Pee', color: SERIES.pee, values: stats.map(s => s.pee) },
          { label: 'Poop', color: SERIES.poop, values: stats.map(s => s.poop) },
          { label: 'Accident', color: SERIES.accident, values: stats.map(s => s.accident) },
        ]} />
      </ChartCard>

      <ChartCard title="Time of day" sub={peakPee.length ? <>Pees cluster around {peakPee.map(p => hourLbl(p.h)).join(', ')}</> : 'Darker means more often'}
        table={{ head: ['Hour', 'Pee', 'Poop', 'Accident', 'Meal'], rows: Array.from({ length: 24 }, (_, h) => [hourLbl(h), hours(isPeeEvent)[h], hours(isPoopEvent)[h], hours(e => e.type === 'accident')[h], hours(e => e.type === 'meal')[h]]) }}>
        <Heatmap rows={[
          { label: 'Pee', counts: hours(isPeeEvent) },
          { label: 'Poop', counts: hours(isPoopEvent) },
          { label: 'Accident', counts: hours(e => e.type === 'accident') },
          { label: 'Meal', counts: hours(e => e.type === 'meal') },
        ]} />
      </ChartCard>

      <ChartCard title="Longest hold between pees" sub={<>Daytime gaps; growing means better bladder control. Median gap: {(() => { const m = median(gaps.map(g => g.median).filter((v): v is number => v != null)); return isNaN(m) ? '—' : fmtDur(m * 60000); })()}</>}
        table={{ head: ['Day', 'Longest', 'Median'], rows: gaps.map(g => [fmtDay(g.key), g.longest == null ? '—' : fmtDur(g.longest * 60000), g.median == null ? '—' : fmtDur(g.median * 60000)]) }}>
        <LineChart keys={keys} values={gaps.map(g => g.longest == null ? null : g.longest / 60)} yMin={0}
          yMax={Math.max(4, Math.ceil(Math.max(0, ...gaps.map(g => (g.longest || 0) / 60))))} color="var(--s1)" fmt={v => `${Math.round(v * 10) / 10}h`} />
      </ChartCard>

      <ChartCard title="Poop consistency" sub="Daily average, 1 hard to 5 watery. Shaded band is the healthy range."
        table={{ head: ['Day', 'Avg score', 'Poops scored'], rows: stats.map(s => [fmtDay(s.key), s.poopScores.length ? mean(s.poopScores).toFixed(1) : '—', s.poopScores.length]) }}>
        <LineChart keys={keys} values={stats.map(s => s.poopScores.length ? mean(s.poopScores) : null)} yMin={1} yMax={5} yTicks={[1, 2, 3, 4, 5]} band={[1.6, 3]} color="var(--s2)" fmt={v => v.toFixed(v % 1 ? 1 : 0)} />
      </ChartCard>

      <ChartCard title="Active minutes" sub={<>Energy mix: {lvl.filter(x => x.n).map(x => `${x.l} ${x.n}`).join(' · ') || 'no activity logged'}</>}
        table={{ head: ['Day', 'Minutes'], rows: stats.map(s => [fmtDay(s.key), s.activityMin]) }}>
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
    </div>
  );
}

// ---------- history ----------
function toCSV(entries: Entry[]) {
  const cols = ['timestamp', 'dog', 'type', 'detail', 'consistency', 'location', 'amount', 'level', 'duration_min', 'flags', 'notes', 'logged_by'] as const;
  const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...entries.map(e => cols.map(c => c === 'timestamp' ? new Date(e.timestamp).toLocaleString() : esc((e as any)[c])).join(','))].join('\n');
}

function HistoryScreen({ store, dogFilter, openEdit }: { store: Store; dogFilter: string; openEdit: (e: Entry) => void }) {
  const [types, setTypes] = useState<EntryType[]>([]);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(150);
  const list = store.entries.filter(e =>
    (dogFilter === 'all' || e.dog === dogFilter) &&
    (!types.length || types.includes(e.type)) &&
    (!q || `${describe(e)} ${e.notes} ${e.logged_by} ${e.flags} ${e.dog}`.toLowerCase().includes(q.toLowerCase())));
  const shown = list.slice(0, limit);
  const groups: { key: string; items: Entry[] }[] = [];
  shown.forEach(e => { const k = dayKey(e.timestamp); const g = groups[groups.length - 1]; if (g && g.key === k) g.items.push(e); else groups.push({ key: k, items: [e] }); });
  const download = () => {
    const blob = new Blob([toCSV(list)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pup-log-${dayKey(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <div className="screen">
      <div className="filters">
        <input className="input search" placeholder="Search notes, places, who…" value={q} onChange={e => setQ(e.target.value)} />
        <Chips scroll options={TYPES.map(t => t.type)} value={types} multi onChange={setTypes} render={t => <>{TYPE_INFO[t as EntryType].icon} {TYPE_INFO[t as EntryType].label}</>} />
        <div className="row-between"><span className="muted small">{list.length} entries</span><button className="chip" onClick={download}>Export CSV</button></div>
      </div>
      {groups.map(g => (
        <section className="card list" key={g.key}>
          <h3 className="list-day">{fmtDay(g.key)} <span className="muted small">{g.items.length}</span></h3>
          {g.items.map(e => <EntryRow key={e.id} e={e} dog={store.dogs.find(d => d.name === e.dog)} showDog={dogFilter === 'all'} onTap={() => openEdit(e)} />)}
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

function DogSheet({ dog, onSave, onClose }: { dog: Dog; onSave: (d: Dog) => Promise<void>; onClose: () => void }) {
  const [d, setD] = useState<Dog>(dog);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const colors = ['#c2652a', '#3a6fb0', '#1f8a5b', '#8a4fc7', '#b8336a', '#6b6b6b'];
  return (
    <Sheet title={dog.name ? `Edit ${dog.name}` : 'Add a dog'} onClose={onClose}
      footer={<button className="btn primary grow" disabled={!d.name || busy} onClick={async () => { setBusy(true); setErr(''); try { await onSave(d); onClose(); } catch (e: any) { setErr(e?.code === 'offline' ? 'You look offline. Try again when connected.' : 'Could not save. ' + (e?.message || '')); setBusy(false); } }}>{busy ? 'Saving…' : 'Save'}</button>}>
      {DOG_FIELDS.map(f => (
        <Field key={f.key} label={f.label}>
          <input className="input" type={f.type || 'text'} placeholder={f.placeholder} value={d[f.key]} onChange={ev => setD({ ...d, [f.key]: ev.target.value })} />
        </Field>
      ))}
      <Field label="Color"><div className="chips">{colors.map(c => <button key={c} className={'swatch' + (d.color === c ? ' on' : '')} style={{ background: c }} onClick={() => setD({ ...d, color: c })} aria-label={c} />)}</div></Field>
      {err && <div className="error">{err}</div>}
    </Sheet>
  );
}

function PackScreen({ store, me, setMe, cfg, signOut, theme, setTheme }: { store: Store; me: string; setMe: (m: string) => void; cfg: Config; signOut: () => void; theme: string; setTheme: (t: string) => void }) {
  const [editing, setEditing] = useState<Dog | null>(null);
  const [editingName, setEditingName] = useState<string | undefined>();
  const [peopleText, setPeopleText] = useState(store.people.join(', '));
  const [copied, setCopied] = useState(false);
  useEffect(() => setPeopleText(store.people.join(', ')), [store.people.join(',')]);
  const joinLink = cfg.demo ? '' : `${location.origin}${location.pathname}#join=${encodeURIComponent(btoa(JSON.stringify({ u: cfg.url, p: cfg.pin })))}`;
  const share = async () => {
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: 'Pup Log', text: 'Tap to open our dog tracker', url: joinLink });
      else { await navigator.clipboard.writeText(joinLink); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    } catch { /* share dismissed */ }
  };
  const blankDog: Dog = { name: '', birthday: '', breed: '', sex: '', color: '#1f8a5b', weight_lbs: '', food: '', meal_amount: '', meals_per_day: '', potty_interval_min: '', meds: '', vet: '', notes: '' };
  return (
    <div className="screen">
      <h2 className="section-title">The pack</h2>
      {store.dogs.map(d => (
        <button key={d.name} className="card dog-card" onClick={() => { setEditing(d); setEditingName(d.name); }}>
          <span className="dog-avatar" style={{ background: dogColor(d) }}>{d.name.slice(0, 1)}</span>
          <span className="entry-main">
            <span className="entry-title">{d.name}</span>
            <span className="entry-sub">{[ageLabel(d), d.breed, d.weight_lbs && `${d.weight_lbs} lb`].filter(Boolean).join(' · ') || 'Tap to add details'}</span>
            <span className="entry-sub">{parseMeds(d).map(m => `${m.name} every ${m.every}d`).join(' · ')}</span>
          </span>
          <span className="muted">Edit</span>
        </button>
      ))}
      <button className="btn ghost wide" onClick={() => { setEditing(blankDog); setEditingName(undefined); }}>+ Add a dog</button>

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

      {editing && <DogSheet dog={editing} onClose={() => setEditing(null)} onSave={d => store.saveDog(d, editingName)} />}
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

// ---------- toast ----------
function Toast({ msg, onUndo, onEdit, onClose }: { msg: string; onUndo?: () => void; onEdit?: () => void; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 5000); return () => clearTimeout(t); }, [msg]);
  return <div className="toast" role="status"><span>{msg}</span>{onEdit && <button onClick={onEdit}>Edit</button>}{onUndo && <button onClick={onUndo}>Undo</button>}</div>;
}

// ---------- main app ----------
function Main({ cfg, signOut }: { cfg: Config; signOut: () => void }) {
  const store = useStore(cfg);
  const [tab, setTab] = useState<'today' | 'insights' | 'history' | 'pack'>('today');
  const [dogFilter, setDogFilter] = useState<string>(() => lsGet('pup.dogFilter') || 'all');
  const [me, setMeState] = useState<string>(() => lsGet('pup.me') || '');
  const [theme, setThemeState] = useState<string>(() => lsGet('pup.theme') || 'auto');
  const [form, setForm] = useState<{ entry: Entry; isNew: boolean } | null>(null);
  const [picker, setPicker] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ids: string[]; entry?: Entry } | null>(null);

  const setMe = (m: string) => { setMeState(m); lsSet('pup.me', m); };
  const setTheme = (t: string) => { setThemeState(t); lsSet('pup.theme', t); };
  useEffect(() => { lsSet('pup.dogFilter', dogFilter); }, [dogFilter]);
  useEffect(() => { if (dogFilter !== 'all' && store.dogs.length && !store.dogs.some(d => d.name === dogFilter)) setDogFilter('all'); }, [store.dogs]);
  useEffect(() => {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  if (store.status === 'bad_pin' && !store.demo) {
    return <div className="setup"><div className="setup-card"><div className="logo">🔒</div><h1>PIN changed</h1><p className="muted">The PIN on the Settings tab no longer matches. Reconnect with the new one, or open a fresh setup link.</p><button className="btn primary wide" onClick={signOut}>Reconnect</button></div></div>;
  }
  if (!me && store.loaded) return <WhoScreen people={store.people} onPick={setMe} />;

  const openNew = (p: Partial<Entry>) => setForm({ entry: blankEntry({ logged_by: me, ...p }), isNew: true });
  const openEdit = (e: Entry) => setForm({ entry: { ...e }, isNew: false });
  const instant = (p: Partial<Entry>) => {
    const e = blankEntry({ logged_by: me, ...p });
    store.add([e]);
    setToast({ msg: `Logged ${e.dog}: ${describe(e).toLowerCase()} at ${fmtTime(e.timestamp)}`, ids: [e.id], entry: e });
  };
  const pickType = (t: EntryType) => {
    setPicker(false);
    openNew({ type: t, dog: dogFilter !== 'all' ? dogFilter : store.dogs.length === 1 ? store.dogs[0].name : '' });
  };
  const save = (es: Entry[]) => {
    if (form?.isNew) {
      store.add(es);
      setToast({ msg: `Logged ${es.map(e => e.dog).join(' & ')}: ${describe(es[0]).toLowerCase()}`, ids: es.map(e => e.id), entry: es.length === 1 ? es[0] : undefined });
    } else {
      store.update(es[0]);
      setToast({ msg: 'Saved', ids: [] });
    }
    setForm(null);
  };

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
          <div className="seg">
            <button className={dogFilter === 'all' ? 'on' : ''} onClick={() => setDogFilter('all')}>Both</button>
            {store.dogs.map(d => <button key={d.name} className={dogFilter === d.name ? 'on' : ''} onClick={() => setDogFilter(d.name)}><DogDot dog={d} /> {d.name}</button>)}
          </div>
        )}
        {store.demo && <div className="demo-banner">Demo mode · sample data on this phone only</div>}
      </header>

      <main>
        {tab === 'today' && <TodayScreen store={store} dogFilter={dogFilter} me={me} openNew={openNew} openEdit={openEdit} instant={instant} />}
        {tab === 'insights' && <InsightsScreen store={store} dogFilter={dogFilter} />}
        {tab === 'history' && <HistoryScreen store={store} dogFilter={dogFilter} openEdit={openEdit} />}
        {tab === 'pack' && <PackScreen store={store} me={me} setMe={setMe} cfg={cfg} signOut={signOut} theme={theme} setTheme={setTheme} />}
      </main>

      <nav className="tabs">
        <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>{Icon.today}<span>Today</span></button>
        <button className={tab === 'insights' ? 'on' : ''} onClick={() => setTab('insights')}>{Icon.insights}<span>Insights</span></button>
        <button className="add" onClick={() => setPicker(true)} aria-label="Log something">{Icon.plus}</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>{Icon.history}<span>History</span></button>
        <button className={tab === 'pack' ? 'on' : ''} onClick={() => setTab('pack')}>{Icon.pack}<span>Pack</span></button>
      </nav>

      {picker && <LogPicker onPick={pickType} onClose={() => setPicker(false)} />}
      {form && <EntrySheet initial={form.entry} isNew={form.isNew} dogs={store.dogs} people={store.people} me={me} allowBoth={form.isNew}
        onSave={save} onClose={() => setForm(null)}
        onDelete={form.isNew ? undefined : () => { store.remove(form.entry.id); setForm(null); setToast({ msg: 'Deleted', ids: [] }); }} />}
      {toast && <Toast msg={toast.msg}
        onUndo={toast.ids.length ? () => { toast.ids.forEach(id => store.remove(id)); setToast(null); } : undefined}
        onEdit={toast.entry ? () => { const e = toast.entry!; setToast(null); setForm({ entry: e, isNew: false }); } : undefined}
        onClose={() => setToast(null)} />}
    </div>
  );
}

function App() {
  const [cfg, setCfg] = useState<Config | null>(() => lsGet('pup.config'));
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
    localStorage.removeItem('pup.config');
    setCfg(null);
  };
  if (!cfg) return <SetupScreen onDone={done} />;
  return <Main key={cfg.demo ? 'demo' : cfg.url + cfg.pin} cfg={cfg} signOut={signOut} />;
}

createRoot(document.getElementById('root')!).render(<App />);
