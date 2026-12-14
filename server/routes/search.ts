import Hardcover from '@server/api/hardcover';
import type { HardcoverSearchMultiResponse } from '@server/api/hardcover/interfaces';
import TheMovieDb from '@server/api/themoviedb';
import type { TmdbSearchMultiResponse } from '@server/api/themoviedb/interfaces';
import { MediaStatus } from '@server/constants/media';
import Media from '@server/entity/Media';
import { findSearchProvider } from '@server/lib/search';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mapSearchResults } from '@server/models/Search';
import { Router } from 'express';

const searchRoutes = Router();

searchRoutes.get('/', async (req, res, next) => {
  const queryString = req.query.query as string;
  const searchProvider = findSearchProvider(queryString.toLowerCase());
  let results: TmdbSearchMultiResponse | HardcoverSearchMultiResponse;

  try {
    if (searchProvider) {
      const [id] = queryString
        .toLowerCase()
        .match(searchProvider.pattern) as RegExpMatchArray;
      results = await searchProvider.search({
        id,
        language: (req.query.language as string) ?? req.locale,
        query: queryString,
      });
    } else if (req.query.type === 'hardcover') {
      if (!getSettings().main.hardcoverapikey) {
        return next({
          status: 503,
          message: 'Hardcover API key is not configured.',
        });
      }

      const hardcover = new Hardcover();

      const excludeAbs =
        req.query.excludeAbs === '1' || req.query.excludeAbs === 'true';
      const requestedPage = Math.max(1, Number(req.query.page) || 1);

      if (!excludeAbs) {
        results = await hardcover.search({
          query: queryString,
          page: requestedPage,
        });
      } else {
        // Keep only books that are not already in Audiobookshelf, scanning
        // search pages from the start until the requested page is filled.
        const pageSize = 25;
        const collected: HardcoverSearchMultiResponse['results'] = [];
        let scanPage = 1;
        const maxScanPages = 8;

        while (
          collected.length < requestedPage * pageSize &&
          scanPage <= maxScanPages
        ) {
          const pageResults = await hardcover.search({
            query: queryString,
            page: scanPage,
          });
          if (!pageResults.results.length) {
            break;
          }

          const pageMedia = await Media.getRelatedMedia(
            req.user,
            pageResults.results.map((result) => ({
              tmdbId: result.id,
              mediaType: result.media_type,
            }))
          );
          const inAbsIds = new Set(
            pageMedia
              .filter(
                (entry) =>
                  entry.status === MediaStatus.AVAILABLE ||
                  entry.status === MediaStatus.PARTIALLY_AVAILABLE
              )
              .map((entry) => entry.tmdbId)
          );

          for (const result of pageResults.results) {
            if (result.media_type !== 'book' || !inAbsIds.has(result.id)) {
              collected.push(result);
            }
          }
          scanPage++;
        }

        results = {
          results: collected.slice(
            (requestedPage - 1) * pageSize,
            requestedPage * pageSize
          ),
          page: requestedPage,
          total_results: collected.length,
          total_pages: Math.max(
            requestedPage,
            Math.ceil(collected.length / pageSize)
          ),
        };
      }
    } else {
      const tmdb = new TheMovieDb();

      results = await tmdb.searchMulti({
        query: queryString,
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
      });
    }

    const media = await Media.getRelatedMedia(
      req.user,
      results.results.map((result) => ({
        tmdbId: result.id,
        mediaType: result.media_type,
      }))
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: mapSearchResults(results.results, media),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve search results.',
    });
  }
});

searchRoutes.get('/keyword', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchKeyword({
      query: req.query.query as string,
      page: Number(req.query.page),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving keyword search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve keyword search results.',
    });
  }
});

searchRoutes.get('/company', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchCompany({
      query: req.query.query as string,
      page: Number(req.query.page),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving company search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve company search results.',
    });
  }
});

export default searchRoutes;
