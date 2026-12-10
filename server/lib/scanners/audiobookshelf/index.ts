import AudiobookshelfAPI from '@server/api/audiobookshelf';
import Hardcover from '@server/api/hardcover';
import type { HardcoverBookResult } from '@server/api/hardcover/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import axios from 'axios';

type SearchBookHit = HardcoverBookResult & {
  isbns?: string[];
  author_names?: string[];
  alternative_titles?: string[];
};

const normIsbn = (s?: string | null): string =>
  (s ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();

const normTitle = (t?: string | null): string =>
  (t ?? '')
    .toLowerCase()
    // Shelfmark imports carry edition notes like "(Unabridged)"; Hardcover
    // titles do not, so parenthesised/bracketed segments must not block a match.
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/^the |^a |^an /, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const surname = (name?: string | null): string => {
  const parts = (name ?? '').replace(/[^A-Za-z ]/g, '').trim().split(/\s+/);
  return (parts[parts.length - 1] ?? '').toLowerCase();
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

class AudiobookshelfScanner {
  public running = false;
  private cancelled = false;

  public status(): { running: boolean } {
    return { running: this.running };
  }

  public cancel(): void {
    this.cancelled = true;
  }

  // Batch-preload identifier -> Hardcover book id mapping via editions
  // lookups (a handful of requests instead of one per item, which
  // otherwise trips Hardcover rate limits).
  private async preloadIdentifierIndex(
    values: string[],
    field: 'isbn_13' | 'isbn_10' | 'asin'
  ): Promise<Map<string, Set<number>>> {
    const index = new Map<string, Set<number>>();
    const unique = [...new Set(values.filter(Boolean))];
    const key = getSettings().main.hardcoverapikey;

    for (let i = 0; i < unique.length; i += 100) {
      const chunk = unique.slice(i, i + 100);
      const list = chunk.map((v) => `"${v}"`).join(',');
      try {
        const { data } = await axios.post(
          'https://api.hardcover.app/v1/graphql',
          {
            query: `query { editions(where: { ${field}: { _in: [${list}] } }) { isbn_13 isbn_10 asin book_id } }`,
          },
          {
            headers: { Authorization: `Bearer ${key}` },
            timeout: 60000,
          }
        );
        const editions = (data?.data?.editions ?? []) as Array<{
          isbn_13?: string;
          isbn_10?: string;
          asin?: string;
          book_id: number;
        }>;
        for (const ed of editions) {
          for (const v of [
            normIsbn(ed.isbn_13),
            normIsbn(ed.isbn_10),
            (ed.asin ?? '').trim().toUpperCase(),
          ]) {
            if (v) {
              if (!index.has(v)) {
                index.set(v, new Set());
              }
              index.get(v)!.add(ed.book_id);
            }
          }
        }
      } catch (e) {
        logger.warn('Audiobookshelf scan: batch edition lookup failed', {
          label: 'Audiobookshelf Scan',
          field,
          error: e instanceof Error ? e.message : 'Unknown error',
        });
      }
    }
    return index;
  }

  public async run(): Promise<void> {
    if (this.running) {
      return;
    }
    const settings = getSettings();
    const absSettings = settings.audiobookshelf;
    if (!absSettings?.syncEnabled) {
      return;
    }
    if (!settings.main.hardcoverapikey) {
      logger.warn(
        'Audiobookshelf scan skipped: Hardcover API key is not configured',
        { label: 'Audiobookshelf Scan' }
      );
      return;
    }

    this.running = true;
    this.cancelled = false;
    let created = 0;
    let updated = 0;
    let unresolved = 0;

    try {
      const api = new AudiobookshelfAPI(absSettings);
      const fetchedItems = await api.getLibraryItems();
      // Dedupe defensively: offset pagination over a live library can repeat items
      const items = [...new Map(fetchedItems.map((i) => [i.id, i])).values()];
      logger.info(
        `Audiobookshelf scan: processing ${items.length} library items`,
        { label: 'Audiobookshelf Scan' }
      );

      const byIsbn13 = await this.preloadIdentifierIndex(
        items.map((i) => normIsbn(i.media?.metadata?.isbn)).filter(
          (v) => v.length === 13
        ),
        'isbn_13'
      );
      const byIsbn10 = await this.preloadIdentifierIndex(
        items.map((i) => normIsbn(i.media?.metadata?.isbn)).filter(
          (v) => v.length === 10
        ),
        'isbn_10'
      );
      const byAsin = await this.preloadIdentifierIndex(
        items
          .map((i) => (i.media?.metadata?.asin ?? '').trim().toUpperCase())
          .filter(Boolean),
        'asin'
      );
      const pickSingle = (
        index: Map<string, Set<number>>,
        value: string
      ): number | null => {
        const set = index.get(value);
        return set && set.size === 1 ? [...set][0] : null;
      };

      const hardcover = new Hardcover();
      const mediaRepository = getRepository(Media);
      const titleCache = new Map<string, number>();

      for (const item of items) {
        if (this.cancelled) {
          logger.info('Audiobookshelf scan cancelled', {
            label: 'Audiobookshelf Scan',
          });
          break;
        }
        const metadata = item.media?.metadata ?? {};

        let media = await mediaRepository.findOne({
          where: { audiobookshelfId: item.id },
        });

        if (!media) {
          const isbn = normIsbn(metadata.isbn);
          const asin = (metadata.asin ?? '').trim().toUpperCase();
          let hcId: number | null = null;
          if (isbn) {
            hcId =
              isbn.length === 13
                ? pickSingle(byIsbn13, isbn)
                : pickSingle(byIsbn10, isbn);
          }
          if (hcId == null && asin) {
            hcId = pickSingle(byAsin, asin);
          }
          if (hcId == null) {
            const coreTitle = (metadata.title ?? '')
              .split(':')[0]
              .trim()
              .replace(/\s*(?:\([^)]*\)|\[[^\]]*\])\s*$/, '');
            const authorSurname = surname(
              metadata.authorName ?? metadata.authors?.[0]?.name
            );
            const cacheKey = `${normTitle(coreTitle)}:${authorSurname}`;
            if (titleCache.has(cacheKey)) {
              hcId = titleCache.get(cacheKey) ?? null;
            } else if (coreTitle) {
              try {
                await sleep(600);
                const query = authorSurname
                  ? `${coreTitle} ${authorSurname}`
                  : coreTitle;
                const { results } = await hardcover.search({
                  query,
                  page: 1,
                });
                const hits = results as SearchBookHit[];
                const coreNorm = normTitle(coreTitle);
                const matches = hits.filter((h) => {
                  if (h.media_type !== 'book') {
                    return false;
                  }
                  const hcTitle = normTitle(h.title);
                  const altTitles = (h.alternative_titles ?? []).map((t) =>
                    normTitle(t)
                  );
                  // Hardcover titles often carry a subtitle the ABS title
                  // lacks (or vice versa): accept an exact match, an
                  // alternative-title match, or a subtitle continuation of
                  // a reasonably specific core title. The unique-match and
                  // author-surname requirements below guard against sequels.
                  const exact = hcTitle === coreNorm || altTitles.includes(coreNorm);
                  const subtitlePrefix =
                    coreNorm.split(' ').length >= 3 &&
                    hcTitle.startsWith(coreNorm + ' ');
                  if (!exact && !subtitlePrefix) {
                    return false;
                  }
                  return (
                    !authorSurname ||
                    !h.author_names?.length ||
                    (h.author_names ?? []).some(
                      (n) => surname(n) === authorSurname
                    )
                  );
                });
                if (matches.length === 1) {
                  hcId = matches[0].id;
                  titleCache.set(cacheKey, hcId);
                }
              } catch (e) {
                logger.warn(
                  'Audiobookshelf scan: Hardcover title search failed',
                  {
                    label: 'Audiobookshelf Scan',
                    error: e instanceof Error ? e.message : 'Unknown error',
                  }
                );
              }
            }
          }

          if (hcId == null) {
            unresolved++;
            continue;
          }
          media =
            (await mediaRepository.findOne({
              where: { tmdbId: hcId, mediaType: MediaType.BOOK },
            })) ?? null;
          if (!media) {
            media = mediaRepository.create({
              mediaType: MediaType.BOOK,
              tmdbId: hcId,
            });
            created++;
          }
        }

        const blocked =
          media.status === MediaStatus.BLOCKLISTED ||
          media.status === MediaStatus.DELETED;
        media.audiobookshelfId = item.id;
        if (!blocked) {
          if (typeof item.addedAt === 'number' && item.addedAt > 0) {
            // Order imported books in Recently Added by when they were
            // added to Audiobookshelf
            media.mediaAddedAt = new Date(item.addedAt);
          }
          if (item.media?.ebookFile != null || item.media?.ebookFormat) {
            media.status = MediaStatus.AVAILABLE;
          }
          media.status4k = MediaStatus.AVAILABLE;
        }
        await mediaRepository.save(media);
        updated++;

        if (!blocked) {
          // Complete approved book requests whose format is now available
          const requestRepository = getRepository(MediaRequest);
          const openRequests = await requestRepository.find({
            where: {
              media: { id: media.id },
              type: MediaType.BOOK,
              status: MediaRequestStatus.APPROVED,
            },
          });
          for (const r of openRequests) {
            if (
              (r.is4k && media.status4k === MediaStatus.AVAILABLE) ||
              (!r.is4k && media.status === MediaStatus.AVAILABLE)
            ) {
              r.status = MediaRequestStatus.COMPLETED;
              await requestRepository.save(r);
            }
          }
        }
      }

      logger.info(
        `Audiobookshelf scan complete: ${updated} linked/updated, ${created} records created, ${unresolved} unresolved`,
        { label: 'Audiobookshelf Scan' }
      );
    } catch (e) {
      logger.error('Audiobookshelf scan failed', {
        label: 'Audiobookshelf Scan',
        error: e instanceof Error ? e.message : 'Unknown error',
      });
    } finally {
      this.running = false;
      this.cancelled = false;
    }
  }
}

export const audiobookshelfScanner = new AudiobookshelfScanner();
