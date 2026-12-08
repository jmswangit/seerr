import AudiobookshelfAPI from '@server/api/audiobookshelf';
import Hardcover from '@server/api/hardcover';
import type { HardcoverBookResult } from '@server/api/hardcover/interfaces';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import axios from 'axios';

type SearchBookHit = HardcoverBookResult & {
  isbns?: string[];
  author_names?: string[];
};

const normIsbn = (s?: string | null): string =>
  (s ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();

const normTitle = (t?: string | null): string =>
  (t ?? '')
    .toLowerCase()
    .replace(/^the |^a |^an /, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const surname = (name?: string | null): string => {
  const parts = (name ?? '').replace(/[^A-Za-z ]/g, '').trim().split(/\s+/);
  return (parts[parts.length - 1] ?? '').toLowerCase();
};

class AudiobookshelfScanner {
  public running = false;
  private cancelled = false;
  private resolveCache = new Map<string, number | null>();

  public status(): { running: boolean } {
    return { running: this.running };
  }

  public cancel(): void {
    this.cancelled = true;
  }

  private async findBookIdByEditionField(
    field: 'isbn_13' | 'isbn_10' | 'asin',
    value: string
  ): Promise<number | null> {
    const cacheKey = `${field}:${value}`;
    if (this.resolveCache.has(cacheKey)) {
      return this.resolveCache.get(cacheKey) ?? null;
    }
    let result: number | null = null;
    try {
      const key = getSettings().main.hardcoverapikey;
      const { data } = await axios.post(
        'https://api.hardcover.app/v1/graphql',
        {
          query: `query { editions(where: { ${field}: { _eq: "${value}" } }) { book_id } }`,
        },
        {
          headers: { Authorization: `Bearer ${key}` },
          timeout: 30000,
        }
      );
      const ids = [
        ...new Set(
          ((data?.data?.editions ?? []) as Array<{ book_id: number }>).map(
            (e) => e.book_id
          )
        ),
      ];
      if (ids.length === 1) {
        result = ids[0];
      }
    } catch (e) {
      logger.warn('Audiobookshelf scan: Hardcover edition lookup failed', {
        label: 'Audiobookshelf Scan',
        error: e instanceof Error ? e.message : 'Unknown error',
      });
    }
    this.resolveCache.set(cacheKey, result);
    return result;
  }

  private async resolveHardcoverId(
    hardcover: Hardcover,
    meta: {
      title?: string;
      isbn?: string;
      asin?: string;
      authorName?: string;
    }
  ): Promise<number | null> {
    const isbn = normIsbn(meta.isbn);
    if (isbn) {
      const byIsbn = await this.findBookIdByEditionField(
        isbn.length === 13 ? 'isbn_13' : 'isbn_10',
        isbn
      );
      if (byIsbn != null) {
        return byIsbn;
      }
    }

    const asin = (meta.asin ?? '').trim().toUpperCase();
    if (asin) {
      const byAsin = await this.findBookIdByEditionField('asin', asin);
      if (byAsin != null) {
        return byAsin;
      }
    }

    const coreTitle = (meta.title ?? '').split(':')[0].trim();
    const authorSurname = surname(meta.authorName);
    const cacheKey = `title:${normTitle(coreTitle)}:${authorSurname}`;
    if (this.resolveCache.has(cacheKey)) {
      return this.resolveCache.get(cacheKey) ?? null;
    }
    let result: number | null = null;
    try {
      const query = authorSurname ? `${coreTitle} ${authorSurname}` : coreTitle;
      const { results } = await hardcover.search({ query, page: 1 });
      const hits = results as SearchBookHit[];
      const matches = hits.filter(
        (h) =>
          h.media_type === 'book' &&
          normTitle(h.title) === normTitle(coreTitle) &&
          (!authorSurname ||
            !h.author_names?.length ||
            (h.author_names ?? []).some((n) => surname(n) === authorSurname))
      );
      if (matches.length === 1) {
        result = matches[0].id;
      }
    } catch (e) {
      logger.warn('Audiobookshelf scan: Hardcover title search failed', {
        label: 'Audiobookshelf Scan',
        error: e instanceof Error ? e.message : 'Unknown error',
      });
    }
    this.resolveCache.set(cacheKey, result);
    return result;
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
    this.resolveCache.clear();
    let created = 0;
    let updated = 0;
    let unresolved = 0;

    try {
      const api = new AudiobookshelfAPI(absSettings);
      const items = await api.getLibraryItems();
      logger.info(
        `Audiobookshelf scan: processing ${items.length} library items`,
        { label: 'Audiobookshelf Scan' }
      );

      const hardcover = new Hardcover();
      const mediaRepository = getRepository(Media);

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
          const hcId = await this.resolveHardcoverId(hardcover, metadata);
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
          if (metadata.ebookFile != null) {
            media.status = MediaStatus.AVAILABLE;
          }
          media.status4k = MediaStatus.AVAILABLE;
        }
        await mediaRepository.save(media);
        updated++;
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
