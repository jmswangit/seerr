import Hardcover from '@server/api/hardcover';
import { MediaType } from '@server/constants/media';
import Media from '@server/entity/Media';
import { getBookRatings } from '@server/lib/bookRatings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mapBookDetails } from '@server/models/Book';
import { mapBookResult } from '@server/models/Search';
import { Router } from 'express';

const bookRoutes = Router();

bookRoutes.get('/:id', async (req, res, next) => {
  if (!getSettings().main.hardcoverapikey) {
    return next({
      status: 503,
      message: 'Hardcover API key is not configured.',
    });
  }

  const hardcover = new Hardcover();

  try {
    const hardcoverBook = await hardcover.getBook(Number(req.params.id));

    const media = await Media.getMedia(hardcoverBook.id, MediaType.BOOK);

    return res
      .status(200)
      .json(mapBookDetails(hardcoverBook, media?.filter(req.user)));
  } catch (e) {
    logger.debug('Something went wrong retrieving book', {
      label: 'API',
      errorMessage: e.message,
      bookId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve book.',
    });
  }
});

bookRoutes.get<{ id: string }>('/:id/similar', async (req, res, next) => {
  if (!getSettings().main.hardcoverapikey) {
    return next({
      status: 503,
      message: 'Hardcover API key is not configured.',
    });
  }

  try {
    const hardcover = new Hardcover();
    const data = await hardcover.getSimilarBooks(Number(req.params.id));

    const media = await Media.getRelatedMedia(
      req.user,
      data.data.books.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.BOOK,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: 1,
      totalPages: 1,
      totalResults: data.data.books.length,
      results: data.data.books.map((result) =>
        mapBookResult(
          result,
          media.find(
            (entry) =>
              entry.tmdbId === result.id && entry.mediaType === MediaType.BOOK
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving similar books', {
      label: 'API',
      errorMessage: e.message,
      bookId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve similar books.',
    });
  }
});

bookRoutes.get<{ id: string }>('/:id/ratings', async (req, res, next) => {
  if (!getSettings().main.hardcoverapikey) {
    return next({
      status: 503,
      message: 'Hardcover API key is not configured.',
    });
  }

  try {
    const hardcover = new Hardcover();
    const book = await hardcover.getBook(Number(req.params.id));

    const phys = book.default_physical_edition;
    const ebook = book.default_ebook_edition;
    const ratings = await getBookRatings(book.id, {
      title: book.title,
      authors: (book.contributions ?? [])
        .map((c) => c.author?.name)
        .filter((name): name is string => Boolean(name)),
      isbn13s: [phys?.isbn_13, ebook?.isbn_13].filter(
        (v): v is string => Boolean(v)
      ),
      isbn10s: [phys?.isbn_10].filter((v): v is string => Boolean(v)),
      asins: [phys?.asin, ebook?.asin].filter((v): v is string => Boolean(v)),
    });

    return res.status(200).json({ ratings });
  } catch (e) {
    logger.debug('Something went wrong retrieving book ratings', {
      label: 'API',
      errorMessage: e.message,
      bookId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve book ratings.',
    });
  }
});

export default bookRoutes;
