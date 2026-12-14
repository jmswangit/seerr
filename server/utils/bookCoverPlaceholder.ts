/**
 * Templated cover placeholder for books with no cover image: a solid
 * book-shaped SVG with the title and author typeset on it (in the style of
 * BookOrbit's generated covers), instead of a generic stock illustration.
 *
 * Layout is width-aware: the title font size is chosen so wrapped lines fit
 * inside the frame with margin, and the author line is truncated to fit.
 */

interface CoverPalette {
  bg: string;
  fg: string;
  accent: string;
}

const PALETTES: CoverPalette[] = [
  { bg: '#5b3a29', fg: '#f3e9dc', accent: '#d9a441' },
  { bg: '#1f3a5f', fg: '#e8eef7', accent: '#7fb3d5' },
  { bg: '#3e2723', fg: '#efebe9', accent: '#c98a5e' },
  { bg: '#263238', fg: '#eceff1', accent: '#90a4ae' },
  { bg: '#4a1942', fg: '#f8e8f5', accent: '#d98cb3' },
  { bg: '#1b4332', fg: '#e9f5ee', accent: '#74c69d' },
  { bg: '#3d348b', fg: '#eae8ff', accent: '#a79bff' },
  { bg: '#713f12', fg: '#fdf3e3', accent: '#e8b34b' },
  { bg: '#7f1d1d', fg: '#fee2e2', accent: '#fca5a5' },
  { bg: '#134e4a', fg: '#ccfbf1', accent: '#5eead4' },
];

const CANVAS_WIDTH = 400;
/** Inner frame spans x=18..382; keep text well inside it. */
const CONTENT_WIDTH = 320;
/** Conservative average glyph advance for Georgia bold, in ems. */
const CHAR_WIDTH_FACTOR = 0.6;

const escapeXml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const wrapTitle = (title: string, maxChars: number): string[] => {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  const pushLongWordInChunks = (word: string) => {
    let rest = word;
    while (rest.length > maxChars) {
      lines.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    current = rest;
  };
  for (const word of words) {
    if (current && `${current} ${word}`.length > maxChars) {
      lines.push(current);
      current = '';
    }
    if (word.length > maxChars) {
      pushLongWordInChunks(word);
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
};

const TITLE_FONT_SIZES = [44, 40, 36, 32, 28, 24];
const MAX_TITLE_LINES = 5;

const layoutTitle = (
  title: string
): { lines: string[]; fontSize: number } => {
  for (const fontSize of TITLE_FONT_SIZES) {
    const maxChars = Math.max(
      4,
      Math.floor(CONTENT_WIDTH / (fontSize * CHAR_WIDTH_FACTOR))
    );
    const lines = wrapTitle(title, maxChars);
    if (lines.length <= MAX_TITLE_LINES) {
      return { lines, fontSize };
    }
  }
  const fontSize = TITLE_FONT_SIZES[TITLE_FONT_SIZES.length - 1];
  const maxChars = Math.max(
    4,
    Math.floor(CONTENT_WIDTH / (fontSize * CHAR_WIDTH_FACTOR))
  );
  return { lines: wrapTitle(title, maxChars).slice(0, MAX_TITLE_LINES), fontSize };
};

const AUTHOR_FONT_SIZE = 20;
const AUTHOR_LETTER_SPACING = 2;

const fitAuthor = (author: string): string => {
  const upper = author.toUpperCase().trim();
  const charWidth = AUTHOR_FONT_SIZE * 0.62 + AUTHOR_LETTER_SPACING;
  const maxChars = Math.floor(CONTENT_WIDTH / charWidth);
  if (upper.length <= maxChars) {
    return upper;
  }
  return `${upper.slice(0, maxChars - 1).trimEnd()}…`;
};

/** Display label for series membership, e.g. "Bride · Book 1" or "Bride". */
export const seriesSubtitle = (
  seriesName?: string,
  position?: number | null
): string => {
  if (!seriesName) {
    return '';
  }
  if (position === null || position === undefined || Number.isNaN(position)) {
    return seriesName;
  }
  const pos = Number.isInteger(position) ? String(position) : String(position);
  return `${seriesName} · Book ${pos}`;
};

const SUBTITLE_FONT_SIZE = 19;
const SUBTITLE_LETTER_SPACING = 2;
const SUBTITLE_MAX_LINES = 2;

/** Word-wrap the series subtitle onto at most two lines, ellipsizing overflow. */
const wrapSeriesSubtitle = (series: string): string[] => {
  const upper = series.toUpperCase().trim();
  if (!upper) {
    return [];
  }
  const charWidth = SUBTITLE_FONT_SIZE * 0.62 + SUBTITLE_LETTER_SPACING;
  const maxChars = Math.max(4, Math.floor(CONTENT_WIDTH / charWidth));
  if (upper.length <= maxChars) {
    return [upper];
  }
  // "SERIES NAME · BOOK N": put the book marker on its own line instead of
  // leaving the separator orphaned at the start of the wrapped second line.
  const sepIndex = upper.lastIndexOf(' · ');
  if (sepIndex > 0) {
    const headLines = wrapTitle(upper.slice(0, sepIndex), maxChars);
    const tail = upper.slice(sepIndex + 3);
    if (headLines.length < SUBTITLE_MAX_LINES && tail.length <= maxChars) {
      return [...headLines, tail];
    }
  }
  const wrapped = wrapTitle(upper, maxChars);
  if (wrapped.length <= SUBTITLE_MAX_LINES) {
    return wrapped;
  }
  const kept = wrapped.slice(0, SUBTITLE_MAX_LINES);
  const last = kept[kept.length - 1];
  kept[kept.length - 1] =
    last.length >= maxChars
      ? `${last.slice(0, maxChars - 1).trimEnd()}…`
      : `${last}…`;
  return kept;
};

export const buildPlaceholderCoverSvg = ({
  title,
  author,
  series,
  seed = 0,
}: {
  title: string;
  author?: string;
  series?: string;
  seed?: number;
}): string => {
  const palette = PALETTES[Math.abs(Math.trunc(seed)) % PALETTES.length];
  const safeTitle = (title || 'Untitled').slice(0, 200);
  const { lines, fontSize } = layoutTitle(safeTitle);
  const lineHeight = fontSize * 1.3;
  const blockHeight = lineHeight * lines.length;
  const titleY = 300 - blockHeight / 2 + fontSize;

  const titleElements = lines
    .map(
      (line, i) =>
        `<text x="${CANVAS_WIDTH / 2}" y="${titleY + i * lineHeight}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${fontSize}" font-weight="bold" fill="${palette.fg}">${escapeXml(line)}</text>`
    )
    .join('');

  const fittedAuthor = author ? fitAuthor(author) : '';
  const authorElement = fittedAuthor
    ? `<text x="${CANVAS_WIDTH / 2}" y="520" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${AUTHOR_FONT_SIZE}" letter-spacing="${AUTHOR_LETTER_SPACING}" fill="${palette.fg}">${escapeXml(fittedAuthor)}</text>`
    : '';

  const subtitleLines = series
    ? wrapSeriesSubtitle(series)
    : [];
  const subtitleGap = fontSize * 0.9 + 16;
  // Keep the subtitle block clear of the fixed author line at y=520.
  const subtitleMaxY = 492 - Math.max(0, subtitleLines.length - 1) * 26;
  const subtitleY = Math.min(
    titleY + (lines.length - 1) * lineHeight + subtitleGap,
    subtitleMaxY
  );
  const subtitleElement = subtitleLines
    .map(
      (line, i) =>
        `<text x="${CANVAS_WIDTH / 2}" y="${subtitleY + i * 26}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="19" letter-spacing="2" fill="${palette.accent}">${escapeXml(line)}</text>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"><rect width="400" height="600" fill="${palette.bg}"/><rect x="18" y="18" width="364" height="564" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.7"/><rect x="200" y="96" width="64" height="3" fill="${palette.accent}"/>${titleElements}${subtitleElement}<rect x="168" y="548" width="64" height="3" fill="${palette.accent}"/>${authorElement}</svg>`;
};

/** Fully encode characters the OpenAPI validator treats as reserved in query values. */
const strictEncode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );

export const placeholderCoverUrl = (
  title: string,
  author: string,
  seed: number,
  series?: string
): string =>
  `/api/v1/discover/books/placeholder-cover?title=${strictEncode(
    title.slice(0, 200)
  )}&author=${strictEncode((author || '').slice(0, 120)  )}&seed=${Math.trunc(
    seed
  )}${series ? `&series=${strictEncode(series.slice(0, 80))}` : ''}&v=2`;
