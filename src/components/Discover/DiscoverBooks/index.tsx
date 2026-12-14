import HardcoverSetup from '@app/components/Common/HardcoverSetup';
import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import type { FilterOptions } from '@app/components/Discover/constants';
import { prepareFilterValues } from '@app/components/Discover/constants';
import useDiscover from '@app/hooks/useDiscover';
import { useBatchUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import Error from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import type { HardcoverGenre } from '@server/api/hardcover/interfaces';
import type { BookResult } from '@server/models/Search';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';
import { useEffect, useState } from 'react';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.DiscoverBooks', {
  discoverbooks: 'Books',
  genre: 'Genre',
  anygenre: 'Any genre',
  sortby: 'Sort by',
  sorttrending: 'Trending',
  sortrating: 'Top rated',
  sortratingscount: 'Most ratings',
  sortuserscount: 'Most users',
  sortnewest: 'Newest',
  sortoldest: 'Oldest',
  sortnewestdate: 'Release date (newest)',
  sortoldestdate: 'Release date (oldest)',
  releasewindow: 'Release window',
  anyrelease: 'Any release date',
  recentrelease: 'Recently released (90 days)',
  upcomingrelease: 'Upcoming (12 months)',
  releasedays: 'Within (days)',
  minrating: 'Min rating',
  minratingscount: 'Min ratings',
  yearfrom: 'Year from',
  yearto: 'Year to',
  excludeabs: 'Not in Audiobookshelf',
  apply: 'Apply',
  clear: 'Clear',
});

const SORT_OPTIONS = [
  { value: 'trending', labelKey: 'sorttrending' },
  { value: 'rating', labelKey: 'sortrating' },
  { value: 'ratings_count', labelKey: 'sortratingscount' },
  { value: 'users_count', labelKey: 'sortuserscount' },
  { value: 'release_year_desc', labelKey: 'sortnewest' },
  { value: 'release_year_asc', labelKey: 'sortoldest' },
  { value: 'release_date_desc', labelKey: 'sortnewestdate' },
  { value: 'release_date_asc', labelKey: 'sortoldestdate' },
] as const;

const RELEASE_WINDOW_OPTIONS = [
  { value: '', labelKey: 'anyrelease' },
  { value: 'recent', labelKey: 'recentrelease' },
  { value: 'upcoming', labelKey: 'upcomingrelease' },
] as const;

const inputClassName =
  'rounded-md border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-gray-100';

const DiscoverBooks = () => {
  const intl = useIntl();
  const router = useRouter();
  const batchUpdateQueryParams = useBatchUpdateQueryParams({});

  const { data: genres } = useSWR<HardcoverGenre[]>(
    '/api/v1/discover/books/genres'
  );

  const [genre, setGenre] = useState('');
  const [sortBy, setSortBy] = useState('trending');
  const [minRating, setMinRating] = useState('');
  const [minRatingsCount, setMinRatingsCount] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [releaseWindow, setReleaseWindow] = useState('');
  const [releaseDays, setReleaseDays] = useState('');
  const [excludeAbs, setExcludeAbs] = useState(false);

  // Keep the form in sync when filters arrive via URL (e.g. a homepage slider link).
  useEffect(() => {
    setGenre(typeof router.query.genre === 'string' ? router.query.genre : '');
    setSortBy(
      typeof router.query.sortBy === 'string' ? router.query.sortBy : 'trending'
    );
    setMinRating(
      typeof router.query.minRating === 'string' ? router.query.minRating : ''
    );
    setMinRatingsCount(
      typeof router.query.minRatingsCount === 'string'
        ? router.query.minRatingsCount
        : ''
    );
    setYearFrom(
      typeof router.query.yearFrom === 'string' ? router.query.yearFrom : ''
    );
    setYearTo(typeof router.query.yearTo === 'string' ? router.query.yearTo : '');
    setReleaseWindow(
      typeof router.query.releaseWindow === 'string'
        ? router.query.releaseWindow
        : ''
    );
    setReleaseDays(
      typeof router.query.releaseDays === 'string' ? router.query.releaseDays : ''
    );
    setExcludeAbs(
      router.query.excludeAbs === '1' || router.query.excludeAbs === 'true'
    );
  }, [router.query]);

  const preparedFilters = prepareFilterValues(router.query);

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
  } = useDiscover<BookResult, unknown, FilterOptions>(
    '/api/v1/discover/books',
    preparedFilters,
    { hideAvailable: !excludeAbs }
  );

  if ((error as any)?.response?.status === 503) {
    return <HardcoverSetup />;
  }

  if (error) {
    return <Error statusCode={500} />;
  }

  const title = intl.formatMessage(messages.discoverbooks);

  const applyFilters = () => {
    batchUpdateQueryParams({
      genre: genre || undefined,
      sortBy: sortBy && sortBy !== 'trending' ? sortBy : undefined,
      minRating: minRating || undefined,
      minRatingsCount: minRatingsCount || undefined,
      yearFrom: yearFrom || undefined,
      yearTo: yearTo || undefined,
      releaseWindow: releaseWindow || undefined,
      releaseDays: releaseWindow ? releaseDays || undefined : undefined,
      excludeAbs: excludeAbs ? '1' : undefined,
    });
  };

  const clearFilters = () => {
    setGenre('');
    setSortBy('trending');
    setMinRating('');
    setMinRatingsCount('');
    setYearFrom('');
    setYearTo('');
    setReleaseWindow('');
    setReleaseDays('');
    setExcludeAbs(false);
    batchUpdateQueryParams({
      genre: undefined,
      sortBy: undefined,
      minRating: undefined,
      minRatingsCount: undefined,
      yearFrom: undefined,
      yearTo: undefined,
      releaseWindow: undefined,
      releaseDays: undefined,
      excludeAbs: undefined,
    });
  };

  return (
    <>
      <PageTitle title={title} />
      <div className="mb-4 flex flex-col justify-between lg:flex-row lg:items-end">
        <Header>{title}</Header>
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col">
          <label htmlFor="book-genre" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.genre)}
          </label>
          <select
            id="book-genre"
            className={inputClassName}
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
          >
            <option value="">{intl.formatMessage(messages.anygenre)}</option>
            {(genres ?? []).map((g) => (
              <option key={g.slug} value={g.slug}>
                {g.tag}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-sort" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.sortby)}
          </label>
          <select
            id="book-sort"
            className={inputClassName}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {intl.formatMessage(
                  messages[option.labelKey as keyof typeof messages]
                )}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-release-window" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.releasewindow)}
          </label>
          <select
            id="book-release-window"
            className={inputClassName}
            value={releaseWindow}
            onChange={(e) => setReleaseWindow(e.target.value)}
          >
            {RELEASE_WINDOW_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {intl.formatMessage(
                  messages[option.labelKey as keyof typeof messages]
                )}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-release-days" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.releasedays)}
          </label>
          <input
            id="book-release-days"
            type="number"
            min="1"
            max="1095"
            className={`${inputClassName} w-24`}
            value={releaseDays}
            onChange={(e) => setReleaseDays(e.target.value)}
            placeholder={releaseWindow === 'upcoming' ? '366' : releaseWindow === 'recent' ? '90' : ''}
            disabled={!releaseWindow}
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-min-rating" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.minrating)}
          </label>
          <input
            id="book-min-rating"
            type="number"
            min="0"
            max="5"
            step="0.1"
            className={`${inputClassName} w-24`}
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            placeholder="4.0"
          />
        </div>
        <div className="flex flex-col">
          <label
            htmlFor="book-min-ratings-count"
            className="mb-1 text-sm text-gray-300"
          >
            {intl.formatMessage(messages.minratingscount)}
          </label>
          <input
            id="book-min-ratings-count"
            type="number"
            min="0"
            step="100"
            className={`${inputClassName} w-28`}
            value={minRatingsCount}
            onChange={(e) => setMinRatingsCount(e.target.value)}
            placeholder="1000"
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-year-from" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.yearfrom)}
          </label>
          <input
            id="book-year-from"
            type="number"
            min="1900"
            max="2100"
            className={`${inputClassName} w-24`}
            value={yearFrom}
            onChange={(e) => setYearFrom(e.target.value)}
            placeholder="2020"
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="book-year-to" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.yearto)}
          </label>
          <input
            id="book-year-to"
            type="number"
            min="1900"
            max="2100"
            className={`${inputClassName} w-24`}
            value={yearTo}
            onChange={(e) => setYearTo(e.target.value)}
            placeholder="2026"
          />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-200">
          <input
            type="checkbox"
            checked={excludeAbs}
            onChange={(e) => setExcludeAbs(e.target.checked)}
          />
          {intl.formatMessage(messages.excludeabs)}
        </label>
        <div className="flex items-center gap-2 pb-1">
          <button
            type="button"
            onClick={applyFilters}
            className="rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500"
          >
            {intl.formatMessage(messages.apply)}
          </button>
          <button
            type="button"
            onClick={clearFilters}
            className="rounded-md px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-800"
          >
            {intl.formatMessage(messages.clear)}
          </button>
        </div>
      </div>
      <ListView
        items={titles}
        isEmpty={isEmpty}
        isLoading={
          isLoadingInitialData || (isLoadingMore && (titles?.length ?? 0) > 0)
        }
        isReachingEnd={isReachingEnd}
        onScrollBottom={fetchMore}
      />
    </>
  );
};

export default DiscoverBooks;
