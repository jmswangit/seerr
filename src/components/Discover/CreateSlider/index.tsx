import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import {
  buildBookFilterParams,
  sliderTitles,
} from '@app/components/Discover/constants';
import MediaSlider from '@app/components/MediaSlider';
import { WatchProviderSelector } from '@app/components/Selector';
import { encodeURIExtraParams } from '@app/hooks/useDiscover';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import type { HardcoverGenre } from '@server/api/hardcover/interfaces';
import type {
  TmdbCompanySearchResponse,
  TmdbGenre,
  TmdbKeywordSearchResponse,
} from '@server/api/themoviedb/interfaces';
import { DiscoverSliderType } from '@server/constants/discover';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import type { GenreSliderItem } from '@server/interfaces/api/discoverInterfaces';
import type { Keyword, ProductionCompany } from '@server/models/common';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import AsyncSelect from 'react-select/async';
import useSWR from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Discover.CreateSlider', {
  addSlider: 'Add Slider',
  editSlider: 'Edit Slider',
  slidernameplaceholder: 'Slider Name',
  providetmdbkeywordid: 'Provide a TMDB Keyword ID',
  providetmdbgenreid: 'Provide a TMDB Genre ID',
  providetmdbsearch: 'Provide a search query',
  providetmdbstudio: 'Provide TMDB Studio ID',
  providetmdbnetwork: 'Provide TMDB Network ID',
  addsuccess: 'Created new slider and saved discover customization settings.',
  addfail: 'Failed to create new slider.',
  editsuccess: 'Edited slider and saved discover customization settings.',
  editfail: 'Failed to edit slider.',
  needresults: 'You need to have at least 1 result.',
  validationDatarequired: 'You must provide a data value.',
  validationTitlerequired: 'You must provide a title.',
  addcustomslider: 'Create Custom Slider',
  searchKeywords: 'Search keywords…',
  searchGenres: 'Search genres…',
  searchStudios: 'Search studios…',
  starttyping: 'Starting typing to search.',
  nooptions: 'No results.',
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
});

type CreateSliderProps = {
  onCreate: () => void;
  slider?: Partial<DiscoverSlider>;
};

type CreateOption = {
  type: DiscoverSliderType;
  title: string;
  dataUrl: string;
  params?: string;
  titlePlaceholderText: string;
  dataPlaceholderText?: string;
};

type BookFilterValues = {
  genre: string;
  sortBy: string;
  minRating: string;
  minRatingsCount: string;
  yearFrom: string;
  yearTo: string;
  releaseWindow: string;
  releaseDays: string;
  excludeAbs: boolean;
};

const DEFAULT_BOOK_FILTERS: BookFilterValues = {
  genre: '',
  sortBy: 'trending',
  minRating: '',
  minRatingsCount: '',
  yearFrom: '',
  yearTo: '',
  releaseWindow: '',
  releaseDays: '',
  excludeAbs: false,
};

const parseBookFilters = (data?: string): BookFilterValues => {
  if (!data) {
    return DEFAULT_BOOK_FILTERS;
  }
  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    const str = (key: string) =>
      typeof parsed[key] === 'string' ? (parsed[key] as string) : '';
    return {
      genre: str('genre'),
      sortBy: str('sortBy') || 'trending',
      minRating: str('minRating'),
      minRatingsCount: str('minRatingsCount'),
      yearFrom: str('yearFrom'),
      yearTo: str('yearTo'),
      releaseWindow: str('releaseWindow'),
      releaseDays: str('releaseDays'),
      excludeAbs: parsed.excludeAbs === true || parsed.excludeAbs === 'true' || parsed.excludeAbs === '1',
    };
  } catch {
    return DEFAULT_BOOK_FILTERS;
  }
};

const serializeBookFilters = (values: BookFilterValues): string => {
  const out: Record<string, string | boolean> = {};
  if (values.genre) out.genre = values.genre;
  if (values.sortBy && values.sortBy !== 'trending') out.sortBy = values.sortBy;
  if (values.minRating) out.minRating = values.minRating;
  if (values.minRatingsCount) out.minRatingsCount = values.minRatingsCount;
  if (values.yearFrom) out.yearFrom = values.yearFrom;
  if (values.yearTo) out.yearTo = values.yearTo;
  if (values.releaseWindow) out.releaseWindow = values.releaseWindow;
  if (values.releaseWindow && values.releaseDays)
    out.releaseDays = values.releaseDays;
  if (values.excludeAbs) out.excludeAbs = true;
  return JSON.stringify(out);
};

const BOOK_SORT_OPTIONS = [
  { value: 'trending', labelKey: 'sorttrending' },
  { value: 'rating', labelKey: 'sortrating' },
  { value: 'ratings_count', labelKey: 'sortratingscount' },
  { value: 'users_count', labelKey: 'sortuserscount' },
  { value: 'release_year_desc', labelKey: 'sortnewest' },
  { value: 'release_year_asc', labelKey: 'sortoldest' },
  { value: 'release_date_desc', labelKey: 'sortnewestdate' },
  { value: 'release_date_asc', labelKey: 'sortoldestdate' },
] as const;

const BOOK_RELEASE_WINDOW_OPTIONS = [
  { value: '', labelKey: 'anyrelease' },
  { value: 'recent', labelKey: 'recentrelease' },
  { value: 'upcoming', labelKey: 'upcomingrelease' },
] as const;

const bookFilterInputClassName =
  'w-full rounded-md border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-gray-100';

const HardcoverBookFilterFields = ({
  initial,
  onChange,
}: {
  initial: BookFilterValues;
  onChange: (values: BookFilterValues) => void;
}) => {
  const intl = useIntl();
  const { data: genres } = useSWR<HardcoverGenre[]>(
    '/api/v1/discover/books/genres'
  );
  const [values, setValues] = useState<BookFilterValues>(initial);
  const syncedRef = useRef(false);

  // Sync the initial filter set into the form once on mount so the preview
  // and submit have a data value even before the user changes a control.
  useEffect(() => {
    if (!syncedRef.current) {
      syncedRef.current = true;
      onChange(values);
    }
  }, [onChange, values]);

  const update = (patch: Partial<BookFilterValues>) => {
    const next = { ...values, ...patch };
    setValues(next);
    onChange(next);
  };

  return (
    <div className="flex flex-col space-y-3">
      <div className="flex flex-col">
        <label htmlFor="hardcover-genre" className="mb-1 text-sm text-gray-300">
          {intl.formatMessage(messages.genre)}
        </label>
        <select
          id="hardcover-genre"
          className={bookFilterInputClassName}
          value={values.genre}
          onChange={(e) => update({ genre: e.target.value })}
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
        <label htmlFor="hardcover-sort" className="mb-1 text-sm text-gray-300">
          {intl.formatMessage(messages.sortby)}
        </label>
        <select
          id="hardcover-sort"
          className={bookFilterInputClassName}
          value={values.sortBy}
          onChange={(e) => update({ sortBy: e.target.value })}
        >
          {BOOK_SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {intl.formatMessage(
                messages[option.labelKey as keyof typeof messages]
              )}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col">
        <label htmlFor="hardcover-release-window" className="mb-1 text-sm text-gray-300">
          {intl.formatMessage(messages.releasewindow)}
        </label>
        <select
          id="hardcover-release-window"
          className={bookFilterInputClassName}
          value={values.releaseWindow}
          onChange={(e) => update({ releaseWindow: e.target.value })}
        >
          {BOOK_RELEASE_WINDOW_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {intl.formatMessage(
                messages[option.labelKey as keyof typeof messages]
              )}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col">
        <label htmlFor="hardcover-release-days" className="mb-1 text-sm text-gray-300">
          {intl.formatMessage(messages.releasedays)}
        </label>
        <input
          id="hardcover-release-days"
          type="number"
          min="1"
          max="1095"
          className={bookFilterInputClassName}
          value={values.releaseDays}
          onChange={(e) => update({ releaseDays: e.target.value })}
          placeholder={
            values.releaseWindow === 'upcoming'
              ? '366'
              : values.releaseWindow === 'recent'
                ? '90'
                : ''
          }
          disabled={!values.releaseWindow}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col">
          <label htmlFor="hardcover-min-rating" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.minrating)}
          </label>
          <input
            id="hardcover-min-rating"
            type="number"
            min="0"
            max="5"
            step="0.1"
            className={bookFilterInputClassName}
            value={values.minRating}
            onChange={(e) => update({ minRating: e.target.value })}
            placeholder="4.0"
          />
        </div>
        <div className="flex flex-col">
          <label
            htmlFor="hardcover-min-ratings-count"
            className="mb-1 text-sm text-gray-300"
          >
            {intl.formatMessage(messages.minratingscount)}
          </label>
          <input
            id="hardcover-min-ratings-count"
            type="number"
            min="0"
            step="100"
            className={bookFilterInputClassName}
            value={values.minRatingsCount}
            onChange={(e) => update({ minRatingsCount: e.target.value })}
            placeholder="1000"
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="hardcover-year-from" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.yearfrom)}
          </label>
          <input
            id="hardcover-year-from"
            type="number"
            min="1900"
            max="2100"
            className={bookFilterInputClassName}
            value={values.yearFrom}
            onChange={(e) => update({ yearFrom: e.target.value })}
            placeholder="2020"
          />
        </div>
        <div className="flex flex-col">
          <label htmlFor="hardcover-year-to" className="mb-1 text-sm text-gray-300">
            {intl.formatMessage(messages.yearto)}
          </label>
          <input
            id="hardcover-year-to"
            type="number"
            min="1900"
            max="2100"
            className={bookFilterInputClassName}
            value={values.yearTo}
            onChange={(e) => update({ yearTo: e.target.value })}
            placeholder="2026"
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-200">
        <input
          type="checkbox"
          checked={values.excludeAbs}
          onChange={(e) => update({ excludeAbs: e.target.checked })}
        />
        {intl.formatMessage(messages.excludeabs)}
      </label>
    </div>
  );
};

const CreateSlider = ({ onCreate, slider }: CreateSliderProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [resultCount, setResultCount] = useState(0);
  const [defaultDataValue, setDefaultDataValue] = useState<
    { label: string; value: number }[] | null
  >(null);

  useEffect(() => {
    if (slider) {
      const loadDefaultKeywords = async (): Promise<void> => {
        if (!slider.data) {
          return;
        }

        const keywords = await Promise.all(
          slider.data.split(',').map(async (keywordId) => {
            const keyword = await axios.get<Keyword | null>(
              `/api/v1/keyword/${keywordId}`
            );
            return keyword.data;
          })
        );

        const validKeywords: Keyword[] = keywords.filter(
          (keyword): keyword is Keyword => keyword !== null
        );

        setDefaultDataValue(
          validKeywords.map((keyword) => ({
            label: keyword.name,
            value: keyword.id,
          }))
        );
      };

      const loadDefaultGenre = async (): Promise<void> => {
        if (!slider.data) {
          return;
        }

        const response = await axios.get<TmdbGenre[]>(
          `/api/v1/genres/${
            slider.type === DiscoverSliderType.TMDB_MOVIE_GENRE ? 'movie' : 'tv'
          }`
        );

        const genre = response.data.find(
          (genre) => genre.id === Number(slider.data)
        );

        setDefaultDataValue([
          {
            label: genre?.name ?? '',
            value: genre?.id ?? 0,
          },
        ]);
      };

      const loadDefaultCompany = async (): Promise<void> => {
        if (!slider.data) {
          return;
        }

        const response = await axios.get<ProductionCompany>(
          `/api/v1/studio/${slider.data}`
        );

        const studio = response.data;

        setDefaultDataValue([
          {
            label: studio.name ?? '',
            value: studio.id ?? 0,
          },
        ]);
      };

      switch (slider.type) {
        case DiscoverSliderType.TMDB_MOVIE_KEYWORD:
        case DiscoverSliderType.TMDB_TV_KEYWORD:
          loadDefaultKeywords();
          break;
        case DiscoverSliderType.TMDB_MOVIE_GENRE:
        case DiscoverSliderType.TMDB_TV_GENRE:
          loadDefaultGenre();
          break;
        case DiscoverSliderType.TMDB_STUDIO:
          loadDefaultCompany();
          break;
      }
    }
  }, [slider]);

  const CreateSliderSchema = Yup.object().shape({
    title: Yup.string().required(
      intl.formatMessage(messages.validationTitlerequired)
    ),
    data: Yup.string().required(
      intl.formatMessage(messages.validationDatarequired)
    ),
  });

  const updateResultCount = useCallback(
    (count: number) => {
      setResultCount(count);
    },
    [setResultCount]
  );

  const loadKeywordOptions = async (inputValue: string) => {
    const results = await axios.get<TmdbKeywordSearchResponse>(
      '/api/v1/search/keyword',
      {
        params: {
          query: encodeURIExtraParams(inputValue),
        },
      }
    );

    return results.data.results.map((result) => ({
      label: result.name,
      value: result.id,
    }));
  };

  const loadCompanyOptions = async (inputValue: string) => {
    if (inputValue === '') {
      return [];
    }

    const results = await axios.get<TmdbCompanySearchResponse>(
      '/api/v1/search/company',
      {
        params: {
          query: encodeURIExtraParams(inputValue),
        },
      }
    );

    return results.data.results.map((result) => ({
      label: result.name,
      value: result.id,
    }));
  };

  const loadMovieGenreOptions = async () => {
    const results = await axios.get<GenreSliderItem[]>(
      '/api/v1/discover/genreslider/movie'
    );

    return results.data.map((result) => ({
      label: result.name,
      value: result.id,
    }));
  };

  const loadTvGenreOptions = async () => {
    const results = await axios.get<GenreSliderItem[]>(
      '/api/v1/discover/genreslider/tv'
    );

    return results.data.map((result) => ({
      label: result.name,
      value: result.id,
    }));
  };

  const options: CreateOption[] = [
    {
      type: DiscoverSliderType.TMDB_MOVIE_KEYWORD,
      title: intl.formatMessage(sliderTitles.tmdbmoviekeyword),
      dataUrl: '/api/v1/discover/movies',
      params: 'keywords=$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbkeywordid),
    },
    {
      type: DiscoverSliderType.TMDB_TV_KEYWORD,
      title: intl.formatMessage(sliderTitles.tmdbtvkeyword),
      dataUrl: '/api/v1/discover/tv',
      params: 'keywords=$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbkeywordid),
    },
    {
      type: DiscoverSliderType.TMDB_MOVIE_GENRE,
      title: intl.formatMessage(sliderTitles.tmdbmoviegenre),
      dataUrl: '/api/v1/discover/movies/genre/$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbgenreid),
    },
    {
      type: DiscoverSliderType.TMDB_TV_GENRE,
      title: intl.formatMessage(sliderTitles.tmdbtvgenre),
      dataUrl: '/api/v1/discover/tv/genre/$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbgenreid),
    },
    {
      type: DiscoverSliderType.TMDB_STUDIO,
      title: intl.formatMessage(sliderTitles.tmdbstudio),
      dataUrl: '/api/v1/discover/movies/studio/$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbstudio),
    },
    {
      type: DiscoverSliderType.TMDB_NETWORK,
      title: intl.formatMessage(sliderTitles.tmdbnetwork),
      dataUrl: '/api/v1/discover/tv/network/$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbnetwork),
    },
    {
      type: DiscoverSliderType.TMDB_SEARCH,
      title: intl.formatMessage(sliderTitles.tmdbsearch),
      dataUrl: '/api/v1/search',
      params: 'query=$value',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
      dataPlaceholderText: intl.formatMessage(messages.providetmdbsearch),
    },
    {
      type: DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES,
      title: intl.formatMessage(sliderTitles.tmdbmoviestreamingservices),
      dataUrl: '/api/v1/discover/movies',
      params: 'watchRegion=$regionValue&watchProviders=$providersValue',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
    },
    {
      type: DiscoverSliderType.TMDB_TV_STREAMING_SERVICES,
      title: intl.formatMessage(sliderTitles.tmdbtvstreamingservices),
      dataUrl: '/api/v1/discover/tv',
      params: 'watchRegion=$regionValue&watchProviders=$providersValue',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
    },
    {
      type: DiscoverSliderType.HARDCOVER_BOOKS,
      title: intl.formatMessage(sliderTitles.hardcoverbooks),
      dataUrl: '/api/v1/discover/books',
      titlePlaceholderText: intl.formatMessage(messages.slidernameplaceholder),
    },
  ];

  return (
    <Formik
      initialValues={
        slider
          ? {
              sliderType: slider.type,
              title: slider.title,
              data: slider.data,
            }
          : {
              sliderType: DiscoverSliderType.TMDB_MOVIE_KEYWORD,
              title: '',
              data: '',
            }
      }
      validationSchema={CreateSliderSchema}
      enableReinitialize
      onSubmit={async (values, { resetForm }) => {
        try {
          if (slider) {
            await axios.put(`/api/v1/settings/discover/${slider.id}`, {
              type: Number(values.sliderType),
              title: values.title,
              data: values.data,
            });
          } else {
            await axios.post('/api/v1/settings/discover/add', {
              type: Number(values.sliderType),
              title: values.title,
              data: values.data,
            });
          }

          addToast(
            intl.formatMessage(
              slider ? messages.editsuccess : messages.addsuccess
            ),
            {
              appearance: 'success',
              autoDismiss: true,
            }
          );
          onCreate();
          resetForm();
        } catch {
          addToast(
            intl.formatMessage(slider ? messages.editfail : messages.addfail),
            {
              appearance: 'error',
              autoDismiss: true,
            }
          );
        }
      }}
    >
      {({ values, isValid, isSubmitting, errors, touched, setFieldValue }) => {
        const activeOption = options.find(
          (option) => option.type === Number(values.sliderType)
        );

        let dataInput: React.ReactNode;

        switch (activeOption?.type) {
          case DiscoverSliderType.TMDB_MOVIE_KEYWORD:
          case DiscoverSliderType.TMDB_TV_KEYWORD:
            dataInput = (
              <AsyncSelect
                key={`keyword-select-${defaultDataValue}`}
                inputId="data"
                isMulti
                className="react-select-container"
                classNamePrefix="react-select"
                noOptionsMessage={({ inputValue }) =>
                  inputValue === ''
                    ? intl.formatMessage(messages.starttyping)
                    : intl.formatMessage(messages.nooptions)
                }
                defaultValue={defaultDataValue}
                loadOptions={loadKeywordOptions}
                placeholder={intl.formatMessage(messages.searchKeywords)}
                onChange={(value) => {
                  const keywords = value.map((item) => item.value).join(',');

                  setFieldValue('data', keywords);
                }}
              />
            );
            break;
          case DiscoverSliderType.TMDB_MOVIE_GENRE:
            dataInput = (
              <AsyncSelect
                key={`movie-genre-select-${defaultDataValue}`}
                className="react-select-container"
                classNamePrefix="react-select"
                defaultValue={defaultDataValue?.[0]}
                defaultOptions
                cacheOptions
                loadOptions={loadMovieGenreOptions}
                placeholder={intl.formatMessage(messages.searchGenres)}
                onChange={(value) => {
                  setFieldValue('data', value?.value.toString());
                }}
              />
            );
            break;
          case DiscoverSliderType.TMDB_TV_GENRE:
            dataInput = (
              <AsyncSelect
                key={`tv-genre-select-${defaultDataValue}}`}
                className="react-select-container"
                classNamePrefix="react-select"
                defaultValue={defaultDataValue?.[0]}
                defaultOptions
                cacheOptions
                loadOptions={loadTvGenreOptions}
                placeholder={intl.formatMessage(messages.searchGenres)}
                onChange={(value) => {
                  setFieldValue('data', value?.value.toString());
                }}
              />
            );
            break;
          case DiscoverSliderType.TMDB_STUDIO:
            dataInput = (
              <AsyncSelect
                key={`studio-select-${defaultDataValue}`}
                className="react-select-container"
                classNamePrefix="react-select"
                defaultValue={defaultDataValue?.[0]}
                defaultOptions
                cacheOptions
                loadOptions={loadCompanyOptions}
                placeholder={intl.formatMessage(messages.searchStudios)}
                onChange={(value) => {
                  setFieldValue('data', value?.value.toString());
                }}
              />
            );
            break;
          case DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES:
            dataInput = (
              <WatchProviderSelector
                type={'movie'}
                region={slider?.data?.split(',')[0]}
                activeProviders={
                  slider?.data
                    ?.split(',')[1]
                    .split('|')
                    .map((v) => Number(v)) ?? []
                }
                onChange={(region, providers) => {
                  setFieldValue('data', `${region},${providers.join('|')}`);
                }}
              />
            );
            break;
          case DiscoverSliderType.TMDB_TV_STREAMING_SERVICES:
            dataInput = (
              <WatchProviderSelector
                type={'tv'}
                region={slider?.data?.split(',')[0]}
                activeProviders={
                  slider?.data
                    ?.split(',')[1]
                    .split('|')
                    .map((v) => Number(v)) ?? []
                }
                onChange={(region, providers) => {
                  setFieldValue('data', `${region},${providers.join('|')}`);
                }}
              />
            );
            break;
          case DiscoverSliderType.HARDCOVER_BOOKS:
            dataInput = (
              <HardcoverBookFilterFields
                initial={parseBookFilters(slider?.data)}
                onChange={(next) =>
                  setFieldValue('data', serializeBookFilters(next))
                }
              />
            );
            break;
          default:
            dataInput = (
              <Field
                type="text"
                name="data"
                id="data"
                placeholder={activeOption?.dataPlaceholderText}
              />
            );
        }

        return (
          <Form data-testid="create-discover-option-form">
            <div className="flex flex-col space-y-2 text-gray-100">
              <Field as="select" id="sliderType" name="sliderType">
                {options.map((option) => (
                  <option value={option.type} key={`type-${option.type}`}>
                    {option.title}
                  </option>
                ))}
              </Field>
              <Field
                type="text"
                name="title"
                id="title"
                placeholder={activeOption?.titlePlaceholderText}
              />
              {errors.title &&
                touched.title &&
                typeof errors.title === 'string' && (
                  <div className="error">{errors.title}</div>
                )}
              {dataInput}
              {errors.data &&
                touched.data &&
                typeof errors.data === 'string' && (
                  <div className="error">{errors.data}</div>
                )}
              <div className="flex-1" />
              {resultCount === 0 ? (
                <Tooltip content={intl.formatMessage(messages.needresults)}>
                  <div>
                    <Button buttonType="primary" buttonSize="sm" disabled>
                      {intl.formatMessage(messages.addSlider)}
                    </Button>
                  </div>
                </Tooltip>
              ) : (
                <div>
                  <Button
                    buttonType="primary"
                    buttonSize="sm"
                    disabled={isSubmitting || !isValid}
                  >
                    {intl.formatMessage(
                      slider ? messages.editSlider : messages.addSlider
                    )}
                  </Button>
                </div>
              )}
            </div>

            {activeOption && values.title && values.data && (
              <div className="relative py-4">
                <MediaSlider
                  sliderKey={`preview-${values.title}`}
                  title={values.title}
                  url={activeOption?.dataUrl.replace(
                    '$value',
                    encodeURIExtraParams(values.data)
                  )}
                  extraParams={
                    activeOption.type === DiscoverSliderType.HARDCOVER_BOOKS
                      ? buildBookFilterParams(values.data)
                      : activeOption.type ===
                          DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES ||
                        activeOption.type ===
                          DiscoverSliderType.TMDB_TV_STREAMING_SERVICES
                      ? activeOption.params
                          ?.replace(
                            '$regionValue',
                            encodeURIExtraParams(values?.data.split(',')[0])
                          )
                          .replace(
                            '$providersValue',
                            encodeURIExtraParams(values?.data.split(',')[1])
                          )
                      : activeOption.params?.replace(
                          '$value',
                          encodeURIExtraParams(values.data)
                        )
                  }
                  onNewTitles={updateResultCount}
                />
              </div>
            )}
          </Form>
        );
      }}
    </Formik>
  );
};

export default CreateSlider;
