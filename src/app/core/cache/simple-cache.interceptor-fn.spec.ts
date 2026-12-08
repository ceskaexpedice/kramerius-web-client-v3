import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { clearSimpleCache, simpleCacheInterceptor } from './simple-cache.interceptor-fn';
import { SKIP_CACHE } from '../services/http-context-tokens';

describe('simpleCacheInterceptor', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;

  beforeEach(() => {
    clearSimpleCache();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([simpleCacheInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    ctrl.verify();
    clearSimpleCache();
  });

  function getTwice(url: string, responseType: 'json' | 'text' = 'json') {
    const opts = responseType === 'text' ? { responseType: 'text' as const } : {};
    http.get(url, opts as any).subscribe();
    ctrl.expectOne(url).flush(responseType === 'text' ? '<alto/>' : { ok: true });
    http.get(url, opts as any).subscribe();
  }

  it('serves a repeated metadata request from the cache', () => {
    getTwice('https://api/items/uuid:1/metadata/mods');
    expect(ctrl.match('https://api/items/uuid:1/metadata/mods').length).toBe(0);
  });

  // Each consumer of a page's OCR (viewer text layer, metadata dialog, TTS, AI
  // panel, in-document search) tags its request with its own
  // X-Kramerius-Intent; a localStorage hit would hide every one after the first.
  // An admin who adds or removes a license must see the new state when the
  // dialog is opened again, not a day-old answer from localStorage.
  it('never caches the admin API', () => {
    const url = 'https://api/search/api/admin/v7.0/items/uuid:1/licenses';
    getTwice(url);
    const second = ctrl.match(url);
    expect(second.length).toBe(1);
    second[0].flush({ licenses: [] });
  });

  it('skips the cache for a request flagged with SKIP_CACHE', () => {
    const url = 'https://api/search/api/client/v7.0/search?q=pid:1';
    const context = new HttpContext().set(SKIP_CACHE, true);
    http.get(url, { context }).subscribe();
    ctrl.expectOne(url).flush({ ok: true });
    http.get(url, { context }).subscribe();
    const second = ctrl.match(url);
    expect(second.length).toBe(1);
    second[0].flush({ ok: true });
  });

  it('never caches ALTO', () => {
    getTwice('https://api/items/uuid:1/ocr/alto', 'text');
    const second = ctrl.match('https://api/items/uuid:1/ocr/alto');
    expect(second.length).toBe(1);
    second.forEach(r => r.flush('<alto/>'));
  });

  // A Blob does not survive JSON serialization (it is stored as `{}`), so a
  // cached hit would hand the caller an empty object instead of the file.
  it('never caches binary responses such as a PDF export', () => {
    const url = 'https://api/pdf/selection?pids=uuid:1&language=cs';
    http.get(url, { responseType: 'blob' }).subscribe();
    ctrl.expectOne(url).flush(new Blob(['%PDF'], { type: 'application/pdf' }));

    let second: Blob | undefined;
    http.get(url, { responseType: 'blob' }).subscribe(b => (second = b));
    const repeat = ctrl.match(url);
    expect(repeat.length).toBe(1);
    repeat.forEach(r => r.flush(new Blob(['%PDF'], { type: 'application/pdf' })));
    expect(second instanceof Blob).toBeTrue();
  });

  it('never caches plain OCR text, including a CDK-source prefixed path', () => {
    getTwice('https://api/items/knav/uuid:1/ocr/text', 'text');
    const second = ctrl.match('https://api/items/knav/uuid:1/ocr/text');
    expect(second.length).toBe(1);
    second.forEach(r => r.flush('text'));
  });
});
