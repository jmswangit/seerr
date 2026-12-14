import ExternalAPI from '@server/api/externalapi';
import {
  AUTHOR,
  BOOK,
  BOOK_RESULT,
  SERIES,
  VALID_BOOK_HEADERS,
} from '@server/api/hardcover/constants';
import cacheManager from '@server/lib/cache';
import { getSettings } from '@server/lib/settings';

import type {
  AuthorByPKResponse,
  BookByPKResponse,
  BookResponse,
  Books,
  BookTrendingResponse,
  HardcoverAuthorDetails,
  HardcoverAuthorResult,
  HardcoverBookDetails,
  HardcoverBookResult,
  HardcoverGenre,
  HardcoverSearchHit,
  HardcoverSearchMultiResponse,
  HardcoverSearchResponse,
  HardcoverSeries,
  SeriesByPKResponse,
  Tags,
} from './interfaces';

export type BookSortBy =
  | 'trending'
  | 'rating'
  | 'ratings_count'
  | 'users_count'
  | 'release_year_desc'
  | 'release_year_asc'
  | 'release_date_desc'
  | 'release_date_asc';

export type BookReleaseWindow = 'recent' | 'upcoming';

export interface BookDiscoverFilters {
  genre?: string;
  minRating?: number;
  minRatingsCount?: number;
  yearFrom?: number;
  yearTo?: number;
  releaseWindow?: BookReleaseWindow;
  releaseDays?: number;
  sortBy?: BookSortBy;
}

interface DiscoverBookOptions {
  page?: number;
  filters?: BookDiscoverFilters;
}

interface SearchOptions {
  query?: string;
  page?: number;
}

const BOOK_SORT_ORDER: Record<Exclude<BookSortBy, 'trending'>, string> = {
  rating: '{rating: desc}',
  ratings_count: '{ratings_count: desc}',
  users_count: '{users_count: desc}',
  release_year_desc: '{release_year: desc}',
  release_year_asc: '{release_year: asc}',
  release_date_desc: '{release_date: desc}',
  release_date_asc: '{release_date: asc}',
};

const hasBookFilters = (filters?: BookDiscoverFilters): boolean =>
  !!filters &&
  !!(
    filters.genre ||
    filters.minRating ||
    filters.minRatingsCount ||
    filters.yearFrom ||
    filters.yearTo ||
    filters.releaseWindow ||
    (filters.sortBy && filters.sortBy !== 'trending')
  );

/** Inclusive release_date range for a named window, relative to today (UTC). */
const releaseWindowRange = (
  window: BookReleaseWindow,
  days?: number
): { gte: string; lte: string } => {
  const toIso = (date: Date) => date.toISOString().split('T')[0];
  const today = new Date();
  const clampDays = (value: number, fallback: number) =>
    Number.isFinite(value) ? Math.min(1095, Math.max(1, Math.floor(value))) : fallback;
  if (window === 'upcoming') {
    const span = clampDays(days ?? 366, 366);
    const from = new Date(today);
    from.setUTCDate(from.getUTCDate() + 1);
    const to = new Date(today);
    to.setUTCDate(to.getUTCDate() + span);
    return { gte: toIso(from), lte: toIso(to) };
  }
  const span = clampDays(days ?? 90, 90);
  const from = new Date(today);
  from.setUTCDate(from.getUTCDate() - span);
  return { gte: toIso(from), lte: toIso(today) };
};

export const getHeader = (tags: Tags): string | null => {
  if (!tags.Genre?.length) {
    return null;
  }

  for (const genre of tags.Genre) {
    if (genre.tagSlug && VALID_BOOK_HEADERS.includes(genre.tagSlug)) {
      return genre.tagSlug;
    }
  }

  return null;
};

class Hardcover extends ExternalAPI {
  constructor() {
    const token = getSettings().main.hardcoverapikey;
    super(
      'https://api.hardcover.app/v1/graphql',
      {},
      {
        nodeCache: cacheManager.getCache('hardcover').data,
        rateLimit: {
          maxRPS: 5,
          maxRequests: 50,
        },
        headers: {
          authorization: `Bearer ${token}`,
        },
      }
    );
  }

  private getTrendingBooks = async (offset = 0): Promise<number[]> => {
    try {
      const now = new Date();
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const fromDate = thirtyDaysAgo.toISOString().split('T')[0];
      const toDate = new Date().toISOString().split('T')[0];

      const data = await this.post<BookTrendingResponse>('/', {
        query: `
          query Books_trending($fromDate: date!, $toDate: date!, $offset: Int!) {
            books_trending(from: $fromDate, to: $toDate, offset: $offset, limit: 50) {
              ids
            }
          }
        `,
        variables: {
          fromDate,
          toDate,
          offset,
        },
      });

      if (!data || !data.data || !data.data.books_trending) {
        throw new Error(
          `Invalid API response structure: ${JSON.stringify(data)}`
        );
      }

      const bookIds = data.data.books_trending.ids;

      if (!Array.isArray(bookIds)) {
        throw new Error(
          `Expected books_trending.ids to be an array, got: ${typeof bookIds}`
        );
      }

      return bookIds;
    } catch (error) {
      throw new Error(`Error fetching trending books: ${error.message}`);
    }
  };

  private createMultiSearchResults = (
    hits: HardcoverSearchHit[]
  ): (HardcoverBookResult | HardcoverAuthorResult)[] => {
    const results = [];
    const seenAuthors = new Set();

    for (const hit of hits) {
      for (const contrib of hit.document.contributions || []) {
        if (
          contrib.contribution === null &&
          contrib.author?.id &&
          !seenAuthors.has(contrib.author.id)
        ) {
          results.push({ ...contrib.author, media_type: 'author' });
          seenAuthors.add(contrib.author.id);
        }
      }

      if (!hit.document.compilation) {
        results.push({
          ...hit.document,
          id: +hit.document.id,
          media_type: 'book',
        });
      }
    }

    return results as (HardcoverBookResult | HardcoverAuthorResult)[];
  };

  public search = async ({
    query,
    page = 1,
  }: SearchOptions = {}): Promise<HardcoverSearchMultiResponse> => {
    try {
      const searchData = await this.post<HardcoverSearchResponse>('/', {
        query: `
          query Search($query: String!, $page: Int!) {
            search(
              query: $query
              page: $page
              per_page: 25
              query_type: "book"
              fields: "title,isbns,series_names,author_names,alternative_titles"
              weights: "5,1,3,5,1"
              sort: "ratings_count:desc,_text_match:desc"
            ) {
              results
            }
          }
        `,
        variables: {
          query: query,
          page: page,
        },
      });

      const hits = searchData.data.search.results.hits || [];

      const results = this.createMultiSearchResults(hits);

      const total_results = searchData.data.search.results.found || 0;
      const per_page = 25;

      return {
        results,
        page: page,
        total_results: total_results,
        total_pages: Math.ceil(total_results / per_page),
      };
    } catch (e) {
      throw new Error(
        `[HARDCOVER] Failed to fetch search results: ${e.message}`
      );
    }
  };

  public getFilteredBooks = async ({
    page = 1,
    filters,
  }: DiscoverBookOptions = {}): Promise<BookResponse> => {
    const f = filters ?? {};
    const limit = 50;
    const offset = Math.floor((page - 1) * limit);

    // Values are interpolated into the GraphQL document, so every filter is
    // validated/normalized here first: genre slugs are restricted to a safe
    // charset and numeric filters must be finite numbers.
    const genre = f.genre && /^[a-z0-9][a-z0-9-]*$/.test(f.genre) ? f.genre : undefined;
    const minRating =
      typeof f.minRating === 'number' && Number.isFinite(f.minRating)
        ? Math.min(5, Math.max(0, f.minRating))
        : undefined;
    const minRatingsCount =
      typeof f.minRatingsCount === 'number' && Number.isFinite(f.minRatingsCount)
        ? Math.max(0, Math.floor(f.minRatingsCount))
        : undefined;
    const yearFrom =
      typeof f.yearFrom === 'number' && Number.isFinite(f.yearFrom)
        ? Math.floor(f.yearFrom)
        : undefined;
    const yearTo =
      typeof f.yearTo === 'number' && Number.isFinite(f.yearTo)
        ? Math.floor(f.yearTo)
        : undefined;
    // Release windows default to popularity (users_count): sorting upcoming
    // by date asc (or recent by date desc) surfaces only tomorrow's/today's
    // smallest releases and buries every notable book in the window.
    const sortBy =
      f.sortBy && f.sortBy !== 'trending' ? f.sortBy : 'users_count';
    const orderBy = BOOK_SORT_ORDER[sortBy];

    const whereParts = [
      'book_status_id: {_eq: 1}',
      'compilation: {_eq: false}',
      'default_physical_edition: {language_id: {_eq: 1}}',
    ];
    if (genre) {
      whereParts.push(
        `taggings: {tag: {slug: {_eq: "${genre}"}, tag_category: {slug: {_eq: "genre"}}}}`
      );
    }
    if (minRating !== undefined) {
      whereParts.push(`rating: {_gte: ${minRating}}`);
    }
    if (minRatingsCount !== undefined) {
      whereParts.push(`ratings_count: {_gte: ${minRatingsCount}}`);
    }
    if (yearFrom !== undefined || yearTo !== undefined) {
      const yearParts: string[] = [];
      if (yearFrom !== undefined) {
        yearParts.push(`_gte: ${yearFrom}`);
      }
      if (yearTo !== undefined) {
        yearParts.push(`_lte: ${yearTo}`);
      }
      whereParts.push(`release_year: {${yearParts.join(', ')}}`);
    }
    if (f.releaseWindow === 'recent' || f.releaseWindow === 'upcoming') {
      const range = releaseWindowRange(f.releaseWindow, f.releaseDays);
      whereParts.push(
        `release_date: {_gte: "${range.gte}", _lte: "${range.lte}"}`
      );
    }

    const data = await this.post<BookResponse>('/', {
      query: `
        query Books_filtered($limit: Int!, $offset: Int!) {
          books(
            where: { ${whereParts.join(', ')} }
            order_by: ${orderBy}
            limit: $limit
            offset: $offset
          ) {
            ${BOOK_RESULT}
          }
        }
      `,
      variables: { limit, offset },
    });

    return {
      data: { books: data.data.books },
      page,
      total_results: 10000,
      total_pages: 200,
    };
  };

  public getBookGenres = async (): Promise<HardcoverGenre[]> => {
    const data = await this.post<{ data: { tags: HardcoverGenre[] } }>('/', {
      query: `
        query BookGenres {
          tags(
            where: {tag_category: {slug: {_eq: "genre"}}}
            order_by: {count: desc}
            limit: 100
          ) {
            slug
            tag
            count
          }
        }
      `,
      variables: {},
    });

    return data.data.tags ?? [];
  };

  public getDiscoverBooks = async ({
    page = 1,
    filters,
  }: DiscoverBookOptions = {}): Promise<BookResponse> => {
    try {
      if (hasBookFilters(filters)) {
        return await this.getFilteredBooks({ page, filters });
      }

      const offset = Math.floor((page - 1) * 50);

      const ids = await this.getTrendingBooks(offset);

      return {
        data: await this.getBooks(ids),
        page: page,
        total_results: 10000,
        total_pages: 200,
      };
    } catch (e) {
      throw new Error(
        `[HARDCOVER] Failed to fetch discover books: ${e.message}`
      );
    }
  };

  public getAuthor = async (
    authorId: number
  ): Promise<HardcoverAuthorDetails> => {
    try {
      const data = await this.post<AuthorByPKResponse>('/', {
        query: `
          query Authors_by_pk($authorId: Int!) {
            authors_by_pk(id: $authorId) {
              ${AUTHOR}
              contributions(
                where: {book: {book_status_id: {_eq: "1"}, compilation: {_eq: false}, default_physical_edition: {language_id: {_eq: 1}}}, _or: [{contribution: {_is_null: true}}, {contribution: {_nin: ["Narrator", "Translator", "Illustrator"]}}]}
                order_by: {book: {users_count: desc}}
              ) {
                id
                book {
                  ${BOOK_RESULT}
                }
              }
            }
          }
        `,
        variables: {
          authorId,
        },
      });

      return data.data.authors_by_pk;
    } catch (e) {
      throw new Error(
        `[HARDCOVER] Failed to fetch author details: ${e.message}`
      );
    }
  };

  public getBooks = async (bookIds: number[]): Promise<Books> => {
    try {
      const data = await this.post<BookResponse>('/', {
        query: `
          query Books($bookIds: [Int!]!) {
              books(where: { id: { _in: $bookIds } }) {
                  ${BOOK_RESULT}
              }
          }
        `,
        variables: {
          bookIds,
        },
      });

      const bookMap = new Map(data.data.books.map((book) => [book.id, book]));

      const orderedBooks = bookIds
        .map((id) => bookMap.get(id))
        .filter((book): book is HardcoverBookResult => book !== undefined);

      return { books: orderedBooks };
    } catch (e) {
      throw new Error(`[HARDCOVER] Failed to fetch book details: ${e.message}`);
    }
  };

  public getBook = async (bookId: number): Promise<HardcoverBookDetails> => {
    try {
      const data = await this.post<BookByPKResponse>('/', {
        query: `
        query Books($bookId: Int!) {
          books_by_pk(id: $bookId ) {
            ${BOOK}
            contributions(order_by: {author: {users_count: desc}}, where: {_or: [{contribution: {_is_null: true}}, {contribution: {_nin: ["Narrator", "Translator", "Illustrator"]}}]}) {
              author {
                ${AUTHOR}
              }
            }
            book_series(order_by: {featured: desc}) {
              position
              series_id
              series {
                ${SERIES}
              }
            }
          }
        }
        `,
        variables: {
          bookId,
        },
      });

      return data.data.books_by_pk;
    } catch (e) {
      throw new Error(`[HARDCOVER] Failed to fetch book details: ${e.message}`);
    }
  };

  /** Other books in the same (featured) series first, then Hardcover's similar books. */
  public getSimilarBooks = async (bookId: number): Promise<BookResponse> => {
    const book = await this.getBook(bookId);

    const seriesBookIds = (
      book.book_series?.[0]?.series?.book_series ?? []
    )
      .map((entry) => entry.book?.id)
      .filter((id): id is number => typeof id === 'number');

    const candidateIds = Array.from(
      new Set([...seriesBookIds, ...(book.cached_similar_book_ids ?? [])])
    ).filter((id) => id !== bookId);

    if (!candidateIds.length) {
      return {
        data: { books: [] },
        page: 1,
        total_results: 0,
        total_pages: 1,
      };
    }

    // Keep English, non-compilation editions only: Hardcover's similar list
    // and series listings include foreign editions and box sets.
    const englishData = await this.post<BookResponse>('/', {
      query: `
        query Books_similar_english($ids: [Int!]!) {
          books(
            where: {
              id: { _in: $ids }
              compilation: { _eq: false }
              _or: [
                { default_physical_edition: { language_id: { _eq: 1 } } }
                { default_ebook_edition: { language_id: { _eq: 1 } } }
                { default_audio_edition: { language_id: { _eq: 1 } } }
              ]
            }
          ) {
            id
          }
        }
      `,
      variables: { ids: candidateIds.slice(0, 50) },
    });
    const englishIds = new Set(
      (englishData.data.books ?? []).map((b) => b.id)
    );
    const filteredIds = candidateIds.filter((id) => englishIds.has(id));
    const ids = (filteredIds.length ? filteredIds : candidateIds).slice(0, 50);

    const fetched = await this.getBooks(ids);
    // Dedupe different editions of the same work by normalized title.
    const seenTitles = new Set<string>();
    const dedupedBooks = fetched.books.filter((b) => {
      const key = b.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!key || seenTitles.has(key)) {
        return false;
      }
      seenTitles.add(key);
      return true;
    });
    const data = { books: dedupedBooks };
    return {
      data,
      page: 1,
      total_results: data.books.length,
      total_pages: 1,
    };
  };

  public getSeries = async (seriesId: number): Promise<HardcoverSeries> => {
    try {
      const data = await this.post<SeriesByPKResponse>('/', {
        query: `
          query Series($seriesId: Int!) {
            series_by_pk(id: $seriesId) {
              id
              name
              description
              primary_books_count
              books_count
              book_series(
                order_by: [{position: asc}, {book: {users_count: desc}}]
                distinct_on: position
                where: {book: {book_status_id: {_eq: "1"}, compilation: {_eq: false}, release_date: {_is_null: false}}, position: {_gt: "0"}}
              ) {
                series_id
                position
                book {
                  ${BOOK_RESULT}
                }
              }
            }
          }
        `,
        variables: {
          seriesId,
        },
      });

      return data.data.series_by_pk;
    } catch (e) {
      throw new Error(`[HARDCOVER] Failed to fetch book details: ${e.message}`);
    }
  };
}

export default Hardcover;
