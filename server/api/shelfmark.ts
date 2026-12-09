import type { ShelfmarkSettings } from '@server/lib/settings';
import axios from 'axios';

export interface ShelfmarkRelease {
  source: string;
  source_id: string;
  [key: string]: unknown;
}

class ShelfmarkAPI {
  private baseUrl: string;

  constructor(private settings: ShelfmarkSettings) {
    const scheme = settings.useSsl ? 'https' : 'http';
    this.baseUrl = `${scheme}://${settings.hostname}:${settings.port}`;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.settings.apiKey}`,
      'Content-Type': 'application/json',
    };
  }

  public async createRequest(
    payload: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const { data } = await axios.post(
      `${this.baseUrl}/api/requests`,
      payload,
      { headers: this.headers(), timeout: 180000 }
    );
    return data as Record<string, unknown>;
  }

  public async listReleases(
    hardcoverId: number,
    contentType: string
  ): Promise<ShelfmarkRelease[]> {
    const { data } = await axios.get(`${this.baseUrl}/api/releases`, {
      params: {
        provider: 'hardcover',
        book_id: String(hardcoverId),
        content_type: contentType,
      },
      headers: this.headers(),
      timeout: 60000,
    });
    return (data.releases ?? []) as ShelfmarkRelease[];
  }

  public async downloadRelease(
    release: ShelfmarkRelease
  ): Promise<Record<string, unknown>> {
    const { data } = await axios.post(
      `${this.baseUrl}/api/releases/download`,
      release,
      { headers: this.headers(), timeout: 180000 }
    );
    return data as Record<string, unknown>;
  }

  public async fulfilRequestSides(
    requestId: number,
    sides: {
      ebook_release_data?: ShelfmarkRelease;
      audiobook_release_data?: ShelfmarkRelease;
    }
  ): Promise<Record<string, unknown>> {
    const { data } = await axios.post(
      `${this.baseUrl}/api/admin/requests/${requestId}/fulfil`,
      sides,
      { headers: this.headers(), timeout: 180000 }
    );
    return data as Record<string, unknown>;
  }

  public async fulfilRequest(
    requestId: number,
    release: ShelfmarkRelease
  ): Promise<Record<string, unknown>> {
    const { data } = await axios.post(
      `${this.baseUrl}/api/admin/requests/${requestId}/fulfil`,
      { release_data: release },
      { headers: this.headers(), timeout: 180000 }
    );
    return data as Record<string, unknown>;
  }
}

export default ShelfmarkAPI;
