import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { SKIP_CACHE, SKIP_ERROR_INTERCEPTOR } from '../../core/services/http-context-tokens';
import { EnvironmentService } from './environment.service';
import { CdkSourceService } from './cdk-source.service';
import { isCdkSourceDisabled, setDisabledCdkSources } from '../utils/cdk-source-status';

/**
 * Libraries learnt from a 503 survive the page reload that switches the reader
 * to another source, so a `sources` answer that lags behind cannot loop us back.
 */
const SEEN_DISABLED_KEY = 'cdk.sourcesSeenDisabled';
const SEEN_DISABLED_TTL = 5 * 60 * 1000;
const LOAD_TIMEOUT = 3000;
const REFRESH_INTERVAL = 2 * 60 * 1000;

interface SourcesResponse {
  sources?: { acronym?: string; enabled?: boolean }[];
}

/**
 * Tracks which CDK member libraries are switched off (e.g. during an outage at
 * the library). Disabled libraries are hidden from the source selector and never
 * picked as a document's source. Fail-open: if `sources` cannot be read, every
 * library counts as enabled, i.e. the client behaves as before.
 */
@Injectable({ providedIn: 'root' })
export class CdkSourceStatusService {
  private http = inject(HttpClient);
  private env = inject(EnvironmentService);
  private cdkSource = inject(CdkSourceService);

  readonly disabled = signal<ReadonlySet<string>>(new Set());

  private fromApi = new Set<string>();
  private seen: Record<string, number> = this.readSeen();
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private switching = false;

  /** Loads the status once (bounded by a short timeout) and keeps it fresh. */
  async init(): Promise<void> {
    await this.load();
    if (!this.refreshTimer) {
      this.refreshTimer = setInterval(() => this.load(), REFRESH_INTERVAL);
    }
  }

  async load(): Promise<void> {
    try {
      const res = await firstValueFrom(
        this.http.get<SourcesResponse>(this.env.getApiUrl('sources'), {
          context: new HttpContext().set(SKIP_ERROR_INTERCEPTOR, true).set(SKIP_CACHE, true),
        }).pipe(timeout(LOAD_TIMEOUT))
      );
      this.fromApi = new Set(
        (res?.sources ?? [])
          .filter(s => s?.acronym && s.enabled === false)
          .map(s => s.acronym as string)
      );
    } catch (err) {
      console.warn('CdkSourceStatusService: could not load sources, treating all as enabled.', err);
    }
    this.publish();
  }

  /** Records a library the backend answered `503 source_disabled` for. */
  markDisabled(code: string): void {
    if (!code || isCdkSourceDisabled(code)) return;
    this.seen = { ...this.readSeen(), ...this.seen, [code]: Date.now() };
    this.writeSeen(this.seen);
    this.publish();
  }

  /**
   * Forgets libraries learnt from a 503, so a retry asks for them again. A
   * library that `sources` still reports as off stays off.
   */
  forgetSeen(codes: string[]): void {
    const seen = { ...this.readSeen(), ...this.seen };
    for (const code of codes) delete seen[code];
    this.seen = seen;
    this.writeSeen(seen);
  }

  private publish(): void {
    const now = Date.now();
    const seen = Object.keys(this.seen).filter(code => now - this.seen[code] < SEEN_DISABLED_TTL);
    const next = new Set([...this.fromApi, ...seen]);
    setDisabledCdkSources(next);
    this.disabled.set(next);
    this.leaveIfCurrentDisabled();
  }

  /**
   * The open document is read from a library that has just been switched off:
   * reload without `?source=`, so the source is picked again from the libraries
   * that are still on. Covers images and tiles too, which load via <img> and
   * never reach the HTTP interceptor.
   */
  private leaveIfCurrentDisabled(): void {
    if (this.switching || !isCdkSourceDisabled(this.cdkSource.getCode())) return;
    this.switching = true;
    const url = new URL(window.location.href);
    url.searchParams.delete('source');
    this.reload(url.toString());
  }

  /** Seam for tests. */
  protected reload(url: string): void {
    window.location.replace(url);
  }

  private readSeen(): Record<string, number> {
    try {
      const raw = JSON.parse(sessionStorage.getItem(SEEN_DISABLED_KEY) ?? '{}') as Record<string, number>;
      const now = Date.now();
      return Object.fromEntries(Object.entries(raw).filter(([, at]) => now - at < SEEN_DISABLED_TTL));
    } catch {
      return {};
    }
  }

  private writeSeen(seen: Record<string, number>): void {
    try {
      sessionStorage.setItem(SEEN_DISABLED_KEY, JSON.stringify(seen));
    } catch {
      // Storage unavailable: the in-memory set still applies for this page.
    }
  }
}
