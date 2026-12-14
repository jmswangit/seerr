import HardcoverSetup from '@app/components/Common/HardcoverSetup';
import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import useDiscover from '@app/hooks/useDiscover';
import { useBatchUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import type {
  AuthorResult,
  BookResult,
  MovieResult,
  PersonResult,
  TvResult,
} from '@server/models/Search';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Search', {
  search: 'Search',
  searchresults: 'Search Results',
  excludeabs: 'Not in Audiobookshelf',
});

const Search = () => {
  const intl = useIntl();
  const router = useRouter();
  const batchUpdateQueryParams = useBatchUpdateQueryParams({});

  const isHardcoverSearch = router.query.type === 'hardcover';
  const excludeAbs =
    router.query.excludeAbs === '1' || router.query.excludeAbs === 'true';

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
  } = useDiscover<
    MovieResult | TvResult | PersonResult | BookResult | AuthorResult
  >(
    `/api/v1/search`,
    {
      query: router.query.query,
      type: router.query.type,
      ...(excludeAbs ? { excludeAbs: '1' } : {}),
    },
    { hideAvailable: false, hideBlocklisted: false, hideRequested: false }
  );

  if ((error as any)?.response?.status === 503) {
    return <HardcoverSetup />;
  }

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  return (
    <>
      <PageTitle title={intl.formatMessage(messages.search)} />
      <div className="mb-5 mt-1 flex flex-wrap items-center justify-between gap-3">
        <Header>{intl.formatMessage(messages.searchresults)}</Header>
        {isHardcoverSearch && (
          <label className="flex items-center gap-2 text-sm text-gray-200">
            <input
              type="checkbox"
              checked={excludeAbs}
              onChange={(e) =>
                batchUpdateQueryParams({
                  excludeAbs: e.target.checked ? '1' : undefined,
                })
              }
            />
            {intl.formatMessage(messages.excludeabs)}
          </label>
        )}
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

export default Search;
