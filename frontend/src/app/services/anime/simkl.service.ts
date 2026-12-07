import { Injectable } from '@angular/core';
import { MyAnimeUpdate, WatchStatus } from '@models/anime';
import { ExtRating } from '@models/components';
import { LiveactionIds, LiveactionUpdate } from '@models/liveaction';
import { ConnectionStatusService } from '@services/connection-status.service';
import { readStoredToken } from '@services/global.service';
import { BehaviorSubject } from 'rxjs';
import { environment } from 'src/environments/environment';

@Injectable({
  providedIn: 'root',
})
export class SimklService {
  private readonly baseUrl = 'https://api.simkl.com/';
  private clientId = '';
  private accessToken = '';
  private userSubject = new BehaviorSubject<SimklUser | undefined>(undefined);

  constructor(private connection: ConnectionStatusService) {
    this.clientId = readStoredToken('simklClientId');
    this.accessToken = readStoredToken('simklAccessToken');
    if (this.accessToken && this.clientId) {
      this.checkLogin()
        .then(user => {
          this.userSubject.next(user);
          if (user) {
            this.connection.clearError('simkl');
          } else {
            this.reportConnectionError();
          }
        })
        .catch(() => {
          this.reportConnectionError();
        });
    }
  }

  private reportConnectionError() {
    this.connection.reportError(
      'simkl',
      'Could not verify your SIMKL session. It may have expired – reconnect to renew it.',
    );
  }

  async login() {
    return new Promise(r => {
      const loginWindow = window.open(environment.backend + 'simkl/auth');
      window.addEventListener('message', async event => {
        if (event.data && event.data.simkl) {
          const data = event.data as { at: string; ex: number; ci: string };
          this.accessToken = data.at;
          localStorage.setItem('simklAccessToken', this.accessToken);
          this.clientId = data.ci;
          localStorage.setItem('simklClientId', this.clientId);
          const user = await this.checkLogin();
          this.userSubject.next(user);
          if (user) this.connection.clearError('simkl');
        }
        loginWindow?.close();
        r(undefined);
      });
    });
  }

  get user() {
    return this.userSubject.asObservable();
  }

  async checkLogin(): Promise<SimklUser | undefined> {
    if (
      !this.accessToken ||
      !this.clientId ||
      this.accessToken === 'null' ||
      this.clientId === 'null'
    ) {
      return;
    }
    const result = await fetch(`${this.baseUrl}users/settings`, {
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
    });
    if (result.ok) {
      const response = (await result.json()) as {
        account?: { id: number };
        user?: { name?: string };
      };
      if (response.account) {
        return { name: response?.user?.name, id: response?.account?.id };
      }
    }
    return;
  }

  async getId(malId: number): Promise<number | undefined> {
    if (!this.clientId) return;
    const result = await fetch(`${this.baseUrl}search/id?mal=${malId}`, {
      headers: new Headers({ 'simkl-api-key': this.clientId }),
    });
    if (result.ok) {
      const response = (await result.json()) as IdSearch[];
      if (response?.length) {
        return response[0].ids.simkl;
      }
    }
    return;
  }

  async getEntry(id: number): Promise<SimklEntry | undefined> {
    if (!this.clientId || !id) return;
    const result = await fetch(
      `${this.baseUrl}anime/${id}?extended=full&client_id=${this.clientId}`,
    );
    if (result.ok) {
      const response = (await result.json()) as SimklEntry;
      return response;
    }
    return;
  }

  async scrobble(ids: { simkl?: number; mal?: number }, number?: number) {
    if (!this.clientId || !this.accessToken || (!ids.simkl && !ids.mal) || !number) return;
    const scrobbleData = { shows: [{ ids, seasons: [{ number: 1, episodes: [{ number }] }] }] };
    const response = await fetch(`${this.baseUrl}sync/history`, {
      method: 'POST',
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
      body: JSON.stringify(scrobbleData),
    });
    if (!response.ok) throw new Error(`SIMKL: HTTP ${response.status}`);
    return response;
  }

  async updateEntry(ids: { simkl?: number; mal?: number }, data: Partial<MyAnimeUpdate>) {
    if (!this.clientId || !this.accessToken || (!ids.simkl && !ids.mal)) return;
    const promises = [];
    if (data.status) {
      promises.push(this.addToList(ids, this.statusFromMal(data.status)));
    }
    if (data.score) {
      promises.push(this.addRating(ids, data.score));
    }
    if (data.num_watched_episodes) {
      promises.push(this.scrobble(ids, data.num_watched_episodes));
    }
    await Promise.all(promises);
  }

  async addToList(ids: { simkl?: number; mal?: number }, list?: SimklList) {
    if (!this.clientId || !this.accessToken || (!ids.simkl && !ids.mal) || !list) return;
    const toListData = { shows: [{ to: list, ids }] };
    const response = await fetch(`${this.baseUrl}sync/add-to-list`, {
      method: 'POST',
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
      body: JSON.stringify(toListData),
    });
    if (!response.ok) throw new Error(`SIMKL: HTTP ${response.status}`);
    return response;
  }

  async deleteEntry(id?: number) {
    if (!this.clientId || !this.accessToken || !id) return;
    const deleteData = { shows: [{ ids: { simkl: id } }] };
    const response = await fetch(`${this.baseUrl}sync/history/remove`, {
      method: 'POST',
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
      body: JSON.stringify(deleteData),
    });
    if (!response.ok) throw new Error(`SIMKL: HTTP ${response.status}`);
    return response;
  }

  async addRating(ids: { simkl?: number; mal?: number }, rating: number) {
    if (!this.clientId || !this.accessToken || (!ids.simkl && !ids.mal)) return;
    const ratingData = { shows: [{ rating, ids }] };
    const response = await fetch(`${this.baseUrl}sync/ratings`, {
      method: 'POST',
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
      body: JSON.stringify(ratingData),
    });
    if (!response.ok) throw new Error(`SIMKL: HTTP ${response.status}`);
    return response;
  }

  async getRating(id?: number): Promise<ExtRating | undefined> {
    if (!this.clientId || !id) return;
    const result = await fetch(`${this.baseUrl}ratings?simkl=${id}`, {
      headers: new Headers({
        'simkl-api-key': this.clientId,
      }),
    });
    if (result.ok) {
      const response = (await result.json()) as { simkl?: { rating: number; votes: number } };
      if (response.simkl?.rating) {
        const nom = response.simkl?.rating;
        return { nom, norm: nom * 10, ratings: response.simkl.votes };
      }
    }
    return;
  }

  /**
   * Live action entries are no anime on SIMKL but movies or TV shows,
   * identified by their TMDB/IMDb IDs.
   */
  async updateLiveaction(ids: LiveactionIds, data: LiveactionUpdate, previousEpisodes = 0) {
    const item = this.liveactionItem(ids);
    if (!this.clientId || !this.accessToken || !item) return;
    const key = ids.mediaType === 'movie' ? 'movies' : 'shows';
    const list = this.statusFromMal(data.status);
    const promises: Array<Promise<Response>> = [];
    // SIMKL movies only know planned, completed and dropped
    if (list && (key === 'shows' || !['watching', 'hold'].includes(list))) {
      promises.push(this.post('sync/add-to-list', { [key]: [{ ...item, to: list }] }));
    }
    if (data.score) {
      promises.push(this.post('sync/ratings', { [key]: [{ ...item, rating: data.score }] }));
    }
    const watched = data.num_watched_episodes || 0;
    if (key === 'shows' && watched > previousEpisodes) {
      const episodes = Array.from({ length: watched - previousEpisodes }, (_, i) => ({
        number: previousEpisodes + i + 1,
      }));
      promises.push(
        this.post('sync/history', {
          shows: [{ ...item, seasons: [{ number: ids.season || 1, episodes }] }],
        }),
      );
    }
    await Promise.all(promises);
  }

  async deleteLiveaction(ids: LiveactionIds) {
    const item = this.liveactionItem(ids);
    if (!this.clientId || !this.accessToken || !item) return;
    const key = ids.mediaType === 'movie' ? 'movies' : 'shows';
    await this.post('sync/history/remove', { [key]: [item] });
  }

  private liveactionItem(ids: LiveactionIds) {
    // The SIMKL ID identifies the entry unambiguously and may be a manual correction
    if (ids.simkl) return { ids: { simkl: ids.simkl } };
    const itemIds: { tmdb?: string; imdb?: string } = {};
    if (ids.tmdb) itemIds.tmdb = String(ids.tmdb);
    if (ids.imdb) itemIds.imdb = ids.imdb;
    return Object.keys(itemIds).length ? { ids: itemIds } : undefined;
  }

  private async post(path: string, body: unknown): Promise<Response> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: new Headers({
        Authorization: `Bearer ${this.accessToken}`,
        'simkl-api-key': this.clientId,
      }),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`SIMKL: HTTP ${response.status}`);
    return response;
  }

  logoff() {
    this.clientId = '';
    this.accessToken = '';
    this.userSubject.next(undefined);
    this.connection.clearError('simkl');
    localStorage.removeItem('simklAccessToken');
    localStorage.removeItem('simklClientId');
  }

  statusFromMal(malStatus?: WatchStatus): SimklList | undefined {
    switch (malStatus) {
      case 'plan_to_watch':
        return 'plantowatch';
      case 'on_hold':
        return 'hold';
      case 'dropped':
        return 'notinteresting';
      case 'watching':
      case 'completed':
        return malStatus;
      default:
        return undefined;
    }
  }

  statusToMal(simklStatus?: SimklList): WatchStatus | undefined {
    switch (simklStatus) {
      case 'plantowatch':
        return 'plan_to_watch';
      case 'hold':
        return 'on_hold';
      case 'notinteresting':
        return 'dropped';
      case 'completed':
      case 'watching':
        return simklStatus;
      default:
        return undefined;
    }
  }
}

interface IdSearch {
  ids: {
    simkl: number;
  };
}

export interface SimklUser {
  id: number;
  name?: string;
}

export type SimklList = 'plantowatch' | 'completed' | 'watching' | 'hold' | 'notinteresting';

export interface SimklEntry {
  title: string;
  ids: { mal: number; imdb?: string };
  relations?: Array<{
    ids: { simkl: number };
    year?: number;
  }>;
  season?: number;
}
