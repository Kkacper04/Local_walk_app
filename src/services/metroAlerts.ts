const WTP_METRO_ALERTS_URL =
  'https://www.wtp.waw.pl/wp-json/wp/v2/impediment?line_number=10182,10183,11088,11029&per_page=15';
const WTP_MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const ALERTS_TIMEOUT_MS = 6000;
const ALERTS_CACHE_TTL_MS = 60000;

const M1_TAXONOMY_IDS = new Set([10182, 11088]);
const M2_TAXONOMY_IDS = new Set([10183, 11029]);

export interface MetroAlert {
  id: number;
  lines: ('M1' | 'M2')[];
  title: string;
  summary: string;
  url: string;
  updatedAt: string;
  isActive: boolean;
}

export interface MetroAlertsSnapshot {
  fetchedAt: number;
  activeByLine: {
    M1: MetroAlert[];
    M2: MetroAlert[];
  };
  allActive: MetroAlert[];
  recentEnded: MetroAlert[];
  offlineFallback?: boolean;
}

let cachedSnapshot: MetroAlertsSnapshot | null = null;

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  bdquo: '„',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  oacute: 'ó',
  Oacute: 'Ó',
  hellip: '…',
};

function safeFromCodePoint(code: number): string {
  return Number.isInteger(code) &&
    code >= 0 &&
    code <= 0x10ffff &&
    (code < 0xd800 || code > 0xdfff)
    ? String.fromCodePoint(code)
    : '';
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (_match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return safeFromCodePoint(code);
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return safeFromCodePoint(code);
    }
    return NAMED_HTML_ENTITIES[entity] ?? ' ';
  });
}

export function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const withoutInline = raw.replace(/<\/?(?:strong|b|em|i|span|a|u)\b[^>]*>/gi, '');
  const withoutTags = withoutInline.replace(/<[^>]*>/g, ' ');
  return decodeHtmlEntities(withoutTags)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

function extractLines(
  lineNumbers: unknown,
  title: string,
  summary: string
): ('M1' | 'M2')[] {
  const found = new Set<'M1' | 'M2'>();

  if (Array.isArray(lineNumbers)) {
    for (const rawId of lineNumbers) {
      const id = typeof rawId === 'number' ? rawId : Number(rawId);
      if (M1_TAXONOMY_IDS.has(id)) found.add('M1');
      if (M2_TAXONOMY_IDS.has(id)) found.add('M2');
    }
  }

  const combinedText = `${title} ${summary}`;
  if (/\b(?:Z?M1)\b/i.test(combinedText)) found.add('M1');
  if (/\b(?:Z?M2)\b/i.test(combinedText)) found.add('M2');

  return Array.from(found);
}

export function isSafeHttpsUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses raw WP REST `/wp/v2/impediment` JSON items into categorized M1/M2 active
 * and recently ended metro disruption alerts.
 */
export function parseWtpMetroAlerts(
  raw: unknown,
  nowMs: number = Date.now()
): MetroAlertsSnapshot {
  const activeByLine: { M1: MetroAlert[]; M2: MetroAlert[] } = {
    M1: [],
    M2: [],
  };
  const allActive: MetroAlert[] = [];
  const recentEnded: MetroAlert[] = [];

  if (!Array.isArray(raw)) {
    return { fetchedAt: nowMs, activeByLine, allActive, recentEnded };
  }

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;

    const id = typeof record.id === 'number' ? record.id : Number(record.id);
    if (!Number.isFinite(id)) continue;

    const titleObj = record.title as Record<string, unknown> | undefined;
    const contentObj = record.content as Record<string, unknown> | undefined;
    const title = stripHtml(titleObj?.rendered ?? record.title);
    const fullSummary = stripHtml(contentObj?.rendered ?? record.content);
    const summary =
      fullSummary.length > 220 ? `${fullSummary.slice(0, 217).trim()}…` : fullSummary;

    if (!title) continue;

    const lines = extractLines(record.line_number, title, fullSummary);
    if (lines.length === 0) continue;

    const meta = (record.meta && typeof record.meta === 'object'
      ? record.meta
      : {}) as Record<string, unknown>;
    const archivedVal = meta._ztm_is_archived;
    const isArchived =
      archivedVal === '1' || archivedVal === 1 || archivedVal === true;
    const startsEnded = /^zako[nń]czon[ey]\b/i.test(title);
    const isActive = !isArchived && !startsEnded;

    const rawLink = typeof record.link === 'string' ? record.link.trim() : '';
    const alert: MetroAlert = {
      id,
      lines,
      title,
      summary,
      url: isSafeHttpsUrl(rawLink) ? rawLink : '',
      updatedAt:
        typeof record.modified === 'string'
          ? record.modified
          : typeof record.date === 'string'
            ? record.date
            : '',
      isActive,
    };

    if (isActive) {
      allActive.push(alert);
      if (lines.includes('M1')) activeByLine.M1.push(alert);
      if (lines.includes('M2')) activeByLine.M2.push(alert);
    } else {
      recentEnded.push(alert);
    }
  }

  return {
    fetchedAt: nowMs,
    activeByLine,
    allActive,
    recentEnded,
  };
}

/**
 * Fetches live Warsaw Metro M1/M2 disruption alerts from the official keyless WTP REST API.
 * Uses a 60s in-memory cache (bypassed via `forceRefresh`), 6000ms AbortController timeout,
 * and falls back gracefully with `offlineFallback: true` without throwing.
 */
export async function fetchMetroAlerts(
  options?: { forceRefresh?: boolean; signal?: AbortSignal }
): Promise<MetroAlertsSnapshot> {
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedSnapshot &&
    now - cachedSnapshot.fetchedAt < ALERTS_CACHE_TTL_MS
  ) {
    return cachedSnapshot;
  }

  if (options?.signal?.aborted) {
    return (
      cachedSnapshot
        ? { ...cachedSnapshot, offlineFallback: true }
        : {
            fetchedAt: now,
            activeByLine: { M1: [], M2: [] },
            allActive: [],
            recentEnded: [],
            offlineFallback: true,
          }
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ALERTS_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(WTP_METRO_ALERTS_URL, {
      signal: controller.signal,
      headers: {
        'User-Agent': WTP_MOBILE_USER_AGENT,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`WTP API HTTP ${response.status}`);
    }

    const data = await response.json();
    const snapshot = parseWtpMetroAlerts(data, Date.now());
    cachedSnapshot = snapshot;
    return snapshot;
  } catch (error) {
    console.warn('WTP metro alerts fetch failed:', error);
    if (cachedSnapshot) {
      return { ...cachedSnapshot, offlineFallback: true };
    }
    return {
      fetchedAt: Date.now(),
      activeByLine: { M1: [], M2: [] },
      allActive: [],
      recentEnded: [],
      offlineFallback: true,
    };
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}
