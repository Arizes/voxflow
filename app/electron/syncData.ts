import type { AppData, HistoryEntry } from '../shared/types';

type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;
const epoch = new Date(0).toISOString();
const stamp = () => new Date().toISOString();
/** `platform` value of a history row whose text was erased because the user deleted it. */
const DELETED = 'deleted';
const preferences = (d: AppData) => ({
  style_rules: { ...d.styleRules, default_style:d.styleRules.categories.other }, transforms: d.transforms,
  settings_sync: { language: d.settings.language, whisperMode: d.settings.whisperMode },
});

// Keep edit times and tombstones across restarts, including edits made offline.
export function track(d: AppData, previous?: Map<string, string>) {
  const meta = d.syncMeta ??= { clocks: {}, removed: {} };
  const next = new Map<string, string>();
  function observe(key: string, value: unknown, initial = epoch) {
    const text = JSON.stringify(value);
    next.set(key, text);
    if (previous && previous.get(key) !== text) {
      meta.clocks[key] = stamp();
      delete meta.removed[key];
    } else meta.clocks[key] ??= initial;
  }
  for (const table of ['dictionary','snippets'] as const) {
    for (const row of d[table]) observe(table + ':' + row.id, row, new Date(row.created_at ?? 0).toISOString());
  }
  observe('preferences', preferences(d));
  for (const [day, stats] of Object.entries(d.stats.daily)) observe('day:' + day, stats);
  if (previous) for (const key of previous.keys()) {
    if (!next.has(key) && !key.startsWith('day:')) {
      meta.removed[key] = true;
      meta.clocks[key] = stamp();
    }
  }
  return next;
}

export function merge(d: AppData, remote: Tables) {
  const meta = d.syncMeta!;
  const writes: Tables = { dictionary: [], snippets: [], preferences: [], history: [], daily_stats: [] };
  for (const table of ['dictionary','snippets'] as const) {
    const prefix = table + ':';
    const local = new Map<string, Row>(d[table].map(x => [x.id, x]));
    const server = new Map(remote[table].map(x => [x.id, x]));
    const ids = new Set([...local.keys(), ...server.keys(), ...Object.keys(meta.removed).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))]);
    for (const id of ids) {
      const key = prefix + id;
      const r = server.get(id);
      const l = local.get(id);
      const time = meta.clocks[key];
      if (r && (!time || Date.parse(r.updated_at) > Date.parse(time))) {
        meta.clocks[key] = r.updated_at;
        if (r.deleted) {
          local.delete(id);
          meta.removed[key] = true;
        } else {
          delete meta.removed[key];
          const base = { id, created_at: Date.parse(r.updated_at) };
          local.set(id, table === 'dictionary'
            ? { ...base, word: r.word, misheard_as: r.misheard_as.filter((v: unknown) => typeof v === 'string'), auto_learned: r.auto_learned }
            : { ...base, trigger: r.trigger, expansion: r.expansion });
        }
      } else if (!r || Date.parse(time) > Date.parse(r.updated_at)) {
        const fields = table === 'dictionary'
          ? { word: l?.word ?? '', misheard_as: l?.misheard_as ?? [], auto_learned: !!l?.auto_learned }
          : { trigger: l?.trigger ?? '', expansion: l?.expansion ?? '' };
        writes[table].push({ id, ...fields, deleted: !l, updated_at: time });
      }
    }
    Object.assign(d, { [table]: [...local.values()] });
  }

  const p = remote.preferences[0];
  if (p && Date.parse(p.updated_at) > Date.parse(meta.clocks.preferences)) {
    const { language, whisperMode } = p.settings_sync;
    if (typeof language === 'string') d.settings.language = language;
    if (typeof whisperMode === 'boolean') d.settings.whisperMode = whisperMode;
    if (p.style_rules?.categories && Array.isArray(p.style_rules.appOverrides))
      d.styleRules = { categories:p.style_rules.categories, appOverrides:p.style_rules.appOverrides };
    else if (['formal','casual','very_casual','excited','code','raw'].includes(p.style_rules?.default_style))
      d.styleRules.categories.other = p.style_rules.default_style;
    if (Array.isArray(p.transforms)) d.transforms = p.transforms;
    meta.clocks.preferences = p.updated_at;
  } else if (!p || Date.parse(meta.clocks.preferences) > Date.parse(p.updated_at)) {
    writes.preferences.push({ ...preferences(d), updated_at: meta.clocks.preferences });
  }

  if (d.settings.historyRetentionDays !== -1) {
    const local = new Map(d.history.map(h => [h.id, h]));
    const server = new Map(remote.history.map(h => [h.id, h]));
    for (const r of remote.history) {
      const key = 'history:' + r.id;
      if (r.platform === DELETED) {
        local.delete(r.id);
        meta.removed[key] = true;
      } else if (meta.removed[key] && meta.clocks[key]) {
        // Deletions recorded by older versions have no clock; those were local only and stay that way.
        writes.history.push({ id: r.id, raw_text: '', polished_text: '', app_name: null, category: null, style: null, language: null,
          words_count: 0, wpm: 0, fixes_count: 0, duration_ms: 0, created_at: r.created_at, platform: DELETED });
      }
    }
    for (const h of local.values()) {
      if (server.has(h.id) && Date.parse(server.get(h.id)!.created_at) >= h.timestamp) continue;
      const { id, raw_text, polished_text, app_name, category, style, language, words_count, wpm, fixes_count, duration_ms } = h;
      writes.history.push({ id, raw_text, polished_text, app_name, category, style, language, words_count, wpm, fixes_count, duration_ms,
        created_at: new Date(h.timestamp).toISOString(), platform: 'desktop' });
    }
    for (const r of remote.history) {
      const timestamp = Date.parse(r.created_at);
      if ((local.get(r.id)?.timestamp ?? -1) >= timestamp || meta.removed['history:' + r.id]) continue;
      const entry: HistoryEntry = {
        id: r.id, timestamp, raw_text: r.raw_text, polished_text: r.polished_text,
        app_name: r.app_name ?? '', window_title: '', style: r.style ?? 'raw', category: r.category ?? 'other',
        mode: 'dictation', language: r.language ?? 'auto', words_count: r.words_count, wpm: r.wpm,
        fixes_count: r.fixes_count, duration_ms: r.duration_ms, asr_latency_ms: 0, polish_latency_ms: 0,
        provider: r.platform ?? 'sync', injected: false, undone: false,
      };
      local.set(r.id, entry);
    }
    d.history = [...local.values()].sort((a,b) => b.timestamp - a.timestamp).slice(0, 2000);
  }

  const stats = d.stats;
  const days = new Map(remote.daily_stats.map(r => [r.day, r]));
  for (const day of new Set([...Object.keys(stats.daily), ...days.keys()])) {
    const l = stats.daily[day];
    const r = days.get(day);
    const key = 'day:' + day;
    const time = meta.clocks[key];
    const words = Math.max(l?.words ?? 0, r?.words ?? 0);
    const count = Math.max(l?.count ?? 0, r?.dictations ?? 0);
    const fixes = Math.max(l?.fixes ?? 0, r?.fixes ?? 0);
    const speech_ms = Math.max(l?.speech_ms ?? 0, r?.speech_ms ?? 0);
    stats.totalWords += words - (l?.words ?? 0);
    stats.totalDictations += count - (l?.count ?? 0);
    stats.totalFixes += fixes - (l?.fixes ?? 0);
    stats.totalDurationMs += speech_ms - (l?.speech_ms ?? 0);
    stats.daily[day] = { words, count, fixes, speech_ms };
    meta.clocks[key] = r && (!time || Date.parse(r.updated_at) > Date.parse(time)) ? r.updated_at : time;
    if (!r || words !== r.words || count !== r.dictations || fixes !== r.fixes || speech_ms !== r.speech_ms) {
      meta.clocks[key] = stamp();
      writes.daily_stats.push({ day, words, dictations: count, fixes, speech_ms, updated_at: meta.clocks[key] });
    }
  }
  return writes;
}
