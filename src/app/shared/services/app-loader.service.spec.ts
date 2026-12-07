import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import { AppLoaderService } from './app-loader.service';
import { AppConfigService } from './app-config.service';
import { EnvironmentService } from './environment.service';
import { SettingsService } from '../../modules/settings/settings.service';
import { PageTitleService } from './page-title.service';
import { AppTranslationService } from '../translation/app-translation.service';
import * as AuthActions from '../../core/auth/store/auth.actions';

describe('AppLoaderService', () => {

  let http: jasmine.SpyObj<HttpClient>;
  let dispatched: any[];

  beforeEach(() => {
    localStorage.removeItem('language');
    http = jasmine.createSpyObj<HttpClient>('HttpClient', ['get']);
    http.get.and.returnValue(of({}) as any);
    dispatched = [];

    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: Store, useValue: { dispatch: (action: any) => dispatched.push(action) } },
        { provide: AppConfigService, useValue: { setConfig: () => {} } },
        { provide: EnvironmentService, useValue: { getApiUrl: (path: string) => `api/${path}` } },
        { provide: SettingsService, useValue: {} },
        { provide: PageTitleService, useValue: {} },
        // First visit: nothing stored, the language came from the browser.
        { provide: AppTranslationService, useValue: { currentLanguage: signal({ code: 'en' }) } },
      ],
    });
  });

  afterEach(() => localStorage.removeItem('language'));

  it('asks for the instance info in the language the app runs in', async () => {
    await (TestBed.inject(AppLoaderService) as any).loadAppConfig();

    expect(http.get).toHaveBeenCalledWith('api/info?language=en');
  });

  // #218: reaching the OAuth callback with a session already stored (logging in
  // again while Keycloak's SSO answers at once) must still restore it into the
  // store, or the header keeps offering "Log in".
  it('restores the stored session on the OAuth callback too', async () => {
    const loader = TestBed.inject(AppLoaderService) as any;
    spyOn(loader, 'isOAuthCallback').and.returnValue(true);

    await loader.appInit();

    expect(dispatched).toContain(AuthActions.checkAuthStatus());
  });
});
