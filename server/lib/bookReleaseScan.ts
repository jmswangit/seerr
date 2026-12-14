import Hardcover from '@server/api/hardcover';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import notificationManager, { Notification } from '@server/lib/notifications';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import {
  placeholderCoverUrl,
  seriesSubtitle,
} from '@server/utils/bookCoverPlaceholder';
import { In } from 'typeorm';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local (server timezone) calendar date as YYYY-MM-DD. */
const localDateStr = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

/**
 * Nightly scan: for books with pending/approved requests whose Hardcover
 * release date has arrived but which are not yet in Audiobookshelf, send a
 * BOOK_RELEASED notification (once per book, tracked on Media.releaseNotifiedAt).
 */
export const runBookReleaseScan = async (): Promise<void> => {
  if (!getSettings().main.hardcoverapikey) {
    logger.debug('Skipping book release scan: no Hardcover API key configured', {
      label: 'Book Release Scan',
    });
    return;
  }

  const hardcover = new Hardcover();
  const requests = await getRepository(MediaRequest).find({
    where: {
      status: In([MediaRequestStatus.PENDING, MediaRequestStatus.APPROVED]),
    },
    relations: { media: true, requestedBy: true },
    order: { createdAt: 'ASC' },
  });

  const byMedia = new Map<number, MediaRequest[]>();
  for (const request of requests) {
    if (request.media?.mediaType !== MediaType.BOOK) {
      continue;
    }
    const existing = byMedia.get(request.media.id) ?? [];
    existing.push(request);
    byMedia.set(request.media.id, existing);
  }

  const today = localDateStr(new Date());
  let notified = 0;

  for (const mediaRequests of byMedia.values()) {
    const media = mediaRequests[0].media;
    if (
      !media ||
      media.releaseNotifiedAt ||
      media.status === MediaStatus.AVAILABLE ||
      media.status === MediaStatus.PARTIALLY_AVAILABLE ||
      media.status === MediaStatus.BLOCKLISTED ||
      media.status === MediaStatus.DELETED
    ) {
      continue;
    }

    let book;
    try {
      book = await hardcover.getBook(media.tmdbId);
    } catch (e) {
      logger.debug('Failed to fetch Hardcover book for release scan', {
        label: 'Book Release Scan',
        errorMessage: e.message,
        tmdbId: media.tmdbId,
      });
      continue;
    }

    const releaseDate = book.release_date?.slice(0, 10);
    if (!releaseDate || releaseDate > today) {
      continue;
    }

    const earliestRequest = mediaRequests[0];
    const requestedOn = localDateStr(new Date(earliestRequest.createdAt));
    // Only notify for books that were requested before they released; books
    // requested afterwards were already released when asked for.
    if (requestedOn > releaseDate) {
      continue;
    }

    const authorNames = (book.contributions ?? [])
      .map((c) => c.author?.name)
      .filter(Boolean)
      .join(', ');
    const image =
      book.image?.url ??
      placeholderCoverUrl(
        book.title,
        authorNames,
        book.id,
        seriesSubtitle(
          book.book_series?.[0]?.series?.name,
          book.book_series?.[0]?.position
        )
      );

    notificationManager.sendNotification(Notification.BOOK_RELEASED, {
      event: 'Book Released',
      notifyAdmin: false,
      notifySystem: true,
      notifyUser: earliestRequest.requestedBy,
      subject: `${book.title} (${releaseDate.slice(0, 4)})`,
      message: `${book.title} was released today (${releaseDate}) and is not yet in Audiobookshelf.`,
      media,
      request: earliestRequest,
      image,
      extra: [
        { name: 'Release Date', value: releaseDate },
        ...(authorNames ? [{ name: 'Author', value: authorNames }] : []),
      ],
    });

    media.releaseNotifiedAt = new Date();
    await getRepository(Media).save(media);
    notified++;
  }

  logger.info(`Book release scan complete: ${notified} notification(s) sent`, {
    label: 'Book Release Scan',
  });
};
