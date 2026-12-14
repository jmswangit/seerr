/**
 * Templated cover placeholder for books with no cover image: a solid
 * book-shaped SVG with the title and author typeset on it (in the style of
 * BookOrbit's generated covers), instead of a generic stock illustration.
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
  for (const word of words) {
    if (current && `${current} ${word}`.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
    while (current.length > maxChars + 6 && lines.length < 6) {
      lines.push(current.slice(0, maxChars));
      current = current.slice(maxChars);
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.slice(0, 6);
};

export const buildPlaceholderCoverSvg = ({
  title,
  author,
  seed = 0,
}: {
  title: string;
  author?: string;
  seed?: number;
}): string => {
  const palette = PALETTES[Math.abs(Math.trunc(seed)) % PALETTES.length];
  const safeTitle = (title || 'Untitled').slice(0, 200);
  const lines = wrapTitle(safeTitle, 18);
  const fontSize = lines.length <= 2 ? 44 : lines.length <= 4 ? 36 : 30;
  const lineHeight = fontSize * 1.25;
  const blockHeight = lineHeight * lines.length;
  const titleY = 300 - blockHeight / 2 + fontSize;

  const titleElements = lines
    .map(
      (line, i) =>
        `<text x="200" y="${titleY + i * lineHeight}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${fontSize}" font-weight="bold" fill="${palette.fg}">${escapeXml(line)}</text>`
    )
    .join('');

  const authorElement = author
    ? `<text x="200" y="520" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="24" letter-spacing="3" fill="${palette.fg}">${escapeXml(
        author.toUpperCase().slice(0, 60)
      )}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"><rect width="400" height="600" fill="${palette.bg}"/><rect x="18" y="18" width="364" height="564" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.7"/><rect x="200" y="96" width="64" height="3" fill="${palette.accent}"/>${titleElements}<rect x="168" y="548" width="64" height="3" fill="${palette.accent}"/>${authorElement}</svg>`;
};

export const placeholderCoverUrl = (
  title: string,
  author: string,
  seed: number
): string =>
  `/api/v1/discover/books/placeholder-cover?title=${encodeURIComponent(
    title.slice(0, 200)
  )}&author=${encodeURIComponent(
    (author || '').slice(0, 120)
  )}&seed=${Math.trunc(seed)}`;
