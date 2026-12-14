import fs from 'node:fs';

/**
 * External book ratings (Amazon, Fable, Goodreads, StoryGraph), ported from
 * BookMeter's per-source lookups and reduced to ratings-only: no review
 * scraping, failures degrade to omission. Matches are keyed by the ISBNs /
 * ASINs Hardcover carries on its physical and ebook editions,Goodreads and
 * Fable/StoryGraph by ISBN or title+author search.
 */

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

export type BookRatingSource = 'amazon' | 'fable' | 'goodreads' | 'storygraph';

export interface BookRating {
  source: BookRatingSource;
  rating: number;
  count?: number;
  url: string;
}

export interface BookRatingsInput {
  title: string;
  authors: string[];
  isbn10s: string[];
  isbn13s: string[];
  asins: string[];
}

// --- tiny HTTP client (manual redirects + per-host cookie jar), GET only ---

interface FetchOptions {
  headers?: Record<string, string>;
  mobile?: boolean;
  timeoutMs?: number;
  retries?: number;
}

interface FetchResult {
  status: number;
  text: string;
  finalUrl: string;
}

const withTimeout = (ms: number): AbortSignal => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  timer.unref?.();
  return controller.signal;
};

async function followGet(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<FetchResult> {
  const jars = new Map<string, Map<string, string>>();
  let current = url;

  for (let hop = 0; hop < 8; hop++) {
    const host = new URL(current).host;
    const jar = jars.get(host) ?? new Map<string, string>();
    jars.set(host, jar);
    const cookie = Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: withTimeout(timeoutMs),
      headers: { ...headers, ...(cookie ? { cookie } : {}) },
    });

    const setCookies =
      (
        res.headers as unknown as {
          getSetCookie?: () => string[];
        }
      ).getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { status: res.status, text: await res.text(), finalUrl: current };
      }
      current = new URL(location, current).toString();
      continue;
    }

    return { status: res.status, text: await res.text(), finalUrl: current };
  }

  throw new Error('Too many redirects');
}

async function fetchText(
  url: string,
  opts: FetchOptions = {}
): Promise<FetchResult> {
  const { headers = {}, mobile = false, timeoutMs = 14000, retries = 1 } = opts;
  const finalHeaders: Record<string, string> = {
    'user-agent': mobile ? MOBILE_UA : UA,
    accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
    'accept-language': 'en-US,en;q=0.9',
    'accept-encoding': 'gzip, deflate, br',
    ...headers,
  };

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await followGet(url, finalHeaders, timeoutMs);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 + attempt * 600));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 + attempt * 600));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed');
}

async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const { text, status } = await fetchText(url, opts);
  if (status < 200 || status >= 300) {
    throw new Error(`HTTP ${status} for ${url}`);
  }
  return JSON.parse(text) as T;
}

// --- in-memory cache with inflight dedupe ---

const cacheStore = new Map<string, { value: unknown; expires: number }>();
const cacheInflight = new Map<string, Promise<unknown>>();

async function cached<T>(
  key: string,
  ttlMs: number,
  fn: () => Promise<T>
): Promise<T> {
  const hit = cacheStore.get(key);
  if (hit && hit.expires > Date.now()) {
    return hit.value as T;
  }
  const running = cacheInflight.get(key);
  if (running) {
    return running as Promise<T>;
  }
  const promise = fn()
    .then((value) => {
      cacheStore.set(key, { value, expires: Date.now() + ttlMs });
      if (cacheStore.size > 400) {
        const now = Date.now();
        for (const [k, v] of cacheStore) {
          if (v.expires <= now) cacheStore.delete(k);
        }
      }
      return value;
    })
    .finally(() => cacheInflight.delete(key));
  cacheInflight.set(key, promise);
  return promise;
}

// --- small helpers ---

const round1 = (n: number): number => Math.round(n * 10) / 10;

const parseCount = (value?: string | number): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (!value) {
    return undefined;
  }
  const cleaned = String(value).replace(/[^0-9.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const toIsbn10 = (isbn13?: string): string | undefined => {
  if (!isbn13 || isbn13.length !== 13 || !isbn13.startsWith('978')) {
    return undefined;
  }
  const core = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += (10 - i) * Number(core[i]);
  }
  const check = (11 - (sum % 11)) % 11;
  return core + (check === 10 ? 'X' : String(check));
};

const stripHtml = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

// --- sources (ratings only) ---

async function lookupAmazon(input: BookRatingsInput): Promise<BookRating | null> {
  const isbn10Candidates = Array.from(
    new Set([
      ...input.isbn10s,
      ...input.isbn13s
        .map((isbn) => toIsbn10(isbn))
        .filter((v): v is string => Boolean(v)),
    ])
  );
  const asinCandidates = Array.from(new Set(input.asins));
  if (!isbn10Candidates.length && !asinCandidates.length) {
    return null;
  }

  try {
    let asin: string | undefined;
    let text = '';

    for (const candidate of isbn10Candidates.slice(0, 4)) {
      const page = await fetchText(`https://www.amazon.com/gp/aw/d/${candidate}`, {
        mobile: true,
        timeoutMs: 15000,
      });
      if (page.status === 200 && /[0-9.]+\s*out of 5 stars/i.test(page.text)) {
        asin = candidate;
        text = page.text;
        break;
      }
    }

    const dpCandidates = Array.from(
      new Set([...asinCandidates, ...isbn10Candidates])
    );
    if (!asin) {
      for (const candidate of dpCandidates.slice(0, 4)) {
        const page = await fetchText(`https://www.amazon.com/dp/${candidate}`, {
          timeoutMs: 15000,
        });
        if (page.status === 200 && /[0-9.]+\s*out of 5 stars/i.test(page.text)) {
          asin = candidate;
          text = page.text;
          break;
        }
      }
    }

    if (!asin) {
      return null;
    }

    const ratingMatch = text.match(/([0-9.]+)\s*out of 5 stars/i);
    const countMatch =
      text.match(/aria-label="([\d,]+)\s*Reviews?"/i) ||
      text.match(/([\d,]+)\s*global ratings/i) ||
      text.match(/([\d,]+)\s*ratings/i);
    const rating = ratingMatch ? round1(Number(ratingMatch[1])) : NaN;

    return {
      source: 'amazon',
      rating,
      count: parseCount(countMatch?.[1]),
      url: `https://www.amazon.com/dp/${asin}`,
    };
  } catch {
    return null;
  }
}

interface FableBook {
  id: string;
  title?: string;
  url?: string;
  review_average?: number | string | null;
  review_count?: number | null;
  authors?: { name?: string }[];
}

async function lookupFable(input: BookRatingsInput): Promise<BookRating | null> {
  const q =
    [input.title, input.authors[0]].filter(Boolean).join(' ') ||
    input.isbn13s[0] ||
    input.isbn10s[0] ||
    '';
  try {
    const search = await fetchJson<{ books?: FableBook[] }>(
      `https://fable.co/api/search?q=${encodeURIComponent(q)}`,
      { timeoutMs: 14000 }
    );
    const books = search.books || [];
    if (!books.length) {
      return null;
    }
    const norm = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const wanted = norm(input.title);
    const wantedAuthor = norm(input.authors[0]);
    const titled = books.filter((b) => {
      const t = norm(b.title);
      return t && wanted && (t === wanted || t.startsWith(wanted) || wanted.startsWith(t));
    });
    // Prefer author-matching candidates: title-prefix matches alone can pick
    // a different book (e.g. "The Justice" for "The Justice of One"). With an
    // author to match against, only author matches or exact titles qualify.
    const authorMatched = titled.filter((b) => {
      const author = norm(b.authors?.[0]?.name);
      return (
        author &&
        wantedAuthor &&
        (author.includes(wantedAuthor) || wantedAuthor.includes(author))
      );
    });
    const exactTitled = titled.filter((b) => norm(b.title) === wanted);
    const pool = authorMatched.length
      ? authorMatched
      : exactTitled.length
        ? exactTitled
        : wantedAuthor
          ? []
          : titled.length
            ? titled
            : books;
    const book = [...pool].sort((a, b) => (b.review_count || 0) - (a.review_count || 0))[0];
    if (!book?.id) {
      return null;
    }
    const ratingNumber =
      typeof book.review_average === 'string'
        ? Number(book.review_average)
        : book.review_average;
    if (!ratingNumber || !Number.isFinite(ratingNumber)) {
      return null;
    }
    return {
      source: 'fable',
      rating: round1(ratingNumber),
      count: book.review_count ?? undefined,
      url: book.url || `https://fable.co/book/${book.id}`,
    };
  } catch {
    return null;
  }
}

interface GoodreadsAutoItem {
  bookId?: string;
  bookUrl?: string;
  avgRating?: string | number;
  ratingsCount?: number;
}

async function lookupGoodreads(
  input: BookRatingsInput
): Promise<BookRating | null> {
  const query =
    input.isbn13s[0] ||
    input.isbn10s[0] ||
    [input.title, input.authors[0]].filter(Boolean).join(' ');
  try {
    const res = await fetchText(
      `https://www.goodreads.com/book/auto_complete?format=json&q=${encodeURIComponent(query)}`,
      { timeoutMs: 12000 }
    );
    if (res.status !== 200) {
      return null;
    }
    let items: GoodreadsAutoItem[] = [];
    try {
      items = JSON.parse(res.text) as GoodreadsAutoItem[];
    } catch {
      return null;
    }
    const item = items.find((i) => i.bookId);
    if (!item?.bookId) {
      return null;
    }
    const rating = item.avgRating ? round1(Number(item.avgRating)) : NaN;
    if (!Number.isFinite(rating)) {
      return null;
    }
    return {
      source: 'goodreads',
      rating,
      count: item.ratingsCount ?? undefined,
      url: item.bookUrl
        ? new URL(item.bookUrl, 'https://www.goodreads.com').toString()
        : `https://www.goodreads.com/book/show/${item.bookId}`,
    };
  } catch {
    return null;
  }
}

const STORYGRAPH_BASE = 'https://app.thestorygraph.com';
const STORYGRAPH_COOKIE_PATH =
  process.env.STORYGRAPH_COOKIES_PATH || '/cookies/storygraph.json';

function storygraphCookieHeader(): string | null {
  try {
    const raw = JSON.parse(fs.readFileSync(STORYGRAPH_COOKIE_PATH, 'utf8')) as
      | { name?: string; value?: string }[]
      | { cookies?: { name?: string; value?: string }[] };
    const list = Array.isArray(raw) ? raw : raw?.cookies || [];
    if (!list.length) {
      return null;
    }
    return list
      .filter((c) => c.name && c.value)
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  } catch {
    return null;
  }
}

async function lookupStorygraph(
  input: BookRatingsInput
): Promise<BookRating | null> {
  const cookie = storygraphCookieHeader();
  if (!cookie) {
    return null;
  }
  const headers = { cookie, accept: 'text/html' };
  const query =
    [input.title, input.authors[0]].filter(Boolean).join(' ') ||
    input.isbn13s[0] ||
    input.isbn10s[0] ||
    '';
  try {
    const search = await fetchText(
      `${STORYGRAPH_BASE}/browse?search_term=${encodeURIComponent(query)}`,
      { headers, timeoutMs: 6000, retries: 0 }
    );
    if (search.status === 403 || /Just a moment/i.test(search.text.slice(0, 2000))) {
      return null;
    }

    let bookId: string | undefined;
    for (const match of search.text.matchAll(
      /href="(\/books\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[^"]*)"/gi
    )) {
      if (!/\/new|\/editions/.test(match[1])) {
        bookId = match[2];
        break;
      }
    }
    if (!bookId) {
      return null;
    }

    const summary = await fetchText(
      `${STORYGRAPH_BASE}/books/${bookId}/community_reviews`,
      { headers, timeoutMs: 6000, retries: 0 }
    );
    if (summary.status !== 200) {
      return null;
    }
    const summaryText = stripHtml(summary.text);
    const summaryMatch = summaryText.match(
      /([0-9.]+)\s*based on\s*([\d,]+)\s*reviews/i
    );
    if (!summaryMatch) {
      return null;
    }
    const rating = round1(Number(summaryMatch[1]));
    if (!Number.isFinite(rating)) {
      return null;
    }
    return {
      source: 'storygraph',
      rating,
      count: parseCount(summaryMatch[2]),
      url: `${STORYGRAPH_BASE}/books/${bookId}`,
    };
  } catch {
    return null;
  }
}

const RATINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export async function getBookRatings(
  bookId: number,
  input: BookRatingsInput
): Promise<BookRating[]> {
  return cached(`ratings:${bookId}`, RATINGS_CACHE_TTL_MS, async () => {
    const settled = await Promise.allSettled([
      lookupAmazon(input),
      lookupFable(input),
      lookupGoodreads(input),
      lookupStorygraph(input),
    ]);
    return settled
      .filter(
        (r): r is PromiseFulfilledResult<BookRating | null> =>
          r.status === 'fulfilled'
      )
      .map((r) => r.value)
      .filter((r): r is BookRating => r !== null && Number.isFinite(r.rating));
  });
}
