import type { AudiobookshelfSettings } from '@server/lib/settings';
import axios from 'axios';

export interface AbsLibraryItem {
  id: string;
  libraryId: string;
  media?: {
    metadata?: {
      title?: string;
      isbn?: string;
      asin?: string;
      authorName?: string;
      ebookFile?: unknown;
    };
  };
}

interface AbsItemsResponse {
  results?: AbsLibraryItem[];
  total?: number;
}

class AudiobookshelfAPI {
  private baseUrl: string;

  constructor(private settings: AudiobookshelfSettings) {
    const scheme = settings.useSsl ? 'https' : 'http';
    this.baseUrl = `${scheme}://${settings.hostname}:${settings.port}`;
  }

  public async getLibraryItems(): Promise<AbsLibraryItem[]> {
    const items: AbsLibraryItem[] = [];
    const limit = 100;
    let offset = 0;

    for (;;) {
      const { data } = await axios.get<AbsItemsResponse>(
        `${this.baseUrl}/api/libraries/${this.settings.libraryId}/items`,
        {
          params: { limit, offset },
          headers: { Authorization: `Bearer ${this.settings.apiKey}` },
          timeout: 30000,
        }
      );
      const results = data.results ?? [];
      items.push(...results);
      offset += results.length;
      if (!results.length || offset >= (data.total ?? 0)) {
        break;
      }
    }

    return items;
  }
}

export default AudiobookshelfAPI;
