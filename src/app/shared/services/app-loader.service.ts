import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Store } from '@ngrx/store';
import { AppTranslationService } from '../translation/app-translation.service';
import { AppConfigService, AppConfig } from './app-config.service';
import { EnvironmentService } from './environment.service';
import * as AuthActions from '../../core/auth/store/auth.actions';
import { firstValueFrom } from 'rxjs';
import { SettingsService } from '../../modules/settings/settings.service';
import {PageTitleService} from './page-title.service';

@Injectable({
  providedIn: 'root'
})
export class AppLoaderService {

  private store = inject(Store);
  private translation = inject(AppTranslationService);
  private http = inject(HttpClient);
  private appConfig = inject(AppConfigService);
  private env = inject(EnvironmentService);
  private settingsService = inject(SettingsService);

  constructor() {
    // Created eagerly for its side effect: it keeps document.title in sync with
    // the route from the first navigation on.
    inject(PageTitleService);
  }

  /**
   * Main app initialization method
   * Handles all app startup logic in a coordinated way
   */
  async appInit(): Promise<void> {

    try {
      // 1. Restore a stored session into the store. Also on the OAuth callback:
      // when it is reached with a session already stored (e.g. logging in again
      // while Keycloak's SSO session answers at once), the callback guard just
      // forwards, and without this the header kept showing "Log in" (#218).
      this.checkAuthStatus();

      // 2. Check if we're in OAuth callback flow
      if (this.isOAuthCallback()) {
        return;
      }

      // 4. Other initialization tasks can be added here
      await this.loadAppConfig();

      // 5. Check for settings URL params and auto-open settings dialog
      this.checkSettingsUrlParams();

      // App bootstrapped successfully — clear chunk-reload guard
      sessionStorage.removeItem('chunk-reload-attempt');

    } catch (error) {
      console.error('AppLoaderService: App initialization failed:', error);
      throw error;
    }
  }

  /**
   * Checks if settings dialog should be opened based on URL params
   * Opens the settings dialog with the specified section if `?settings=true` is in URL
   */
  private checkSettingsUrlParams(): void {
    const urlParams = new URLSearchParams(window.location.search);

    if (urlParams.get('settings') === 'true') {
      const section = urlParams.get('settings_section') || undefined;
      const expandMoreInfo = urlParams.get('more_info') === 'true';

      // Small delay to ensure app is fully initialized before opening dialog
      setTimeout(() => {
        this.settingsService.openSettingsDialog(section, expandMoreInfo);
      }, 100);
    }
  }

  /**
   * Detects if the current page load is part of an OAuth callback flow
   */
  private isOAuthCallback(): boolean {
    const currentPath = window.location.pathname;
    const urlParams = new URLSearchParams(window.location.search);

    // Check if we're on the callback route
    const isCallbackRoute = currentPath.includes('/auth/callback');

    // Check if we have an OAuth code parameter
    const hasCodeParam = urlParams.has('code');

    return isCallbackRoute || hasCodeParam;
  }

  /**
   * Triggers authentication status check for session restoration
   */
  private checkAuthStatus(): void {
    this.store.dispatch(AuthActions.checkAuthStatus());
  }

  /**
   * Load app-wide configuration from Kramerius API
   * Fetches configuration including pdfMaxRange, version, etc.
   */
  private async loadAppConfig(): Promise<void> {
    try {
      // The language the app actually runs in. Only a language picked earlier is
      // stored; on a first visit it comes from the browser, and the stored value
      // alone sent `cs` to an English reader.
      const language = this.translation.currentLanguage().code;
      const apiUrl = this.env.getApiUrl(`info?language=${language}`);

      const config = await firstValueFrom(this.http.get<AppConfig>(apiUrl));

      this.appConfig.setConfig(config);
    } catch (error) {
      console.error('AppLoaderService: Failed to load API configuration, using defaults', error);
      // AppConfigService already has default values, so we don't need to do anything
    }
  }
}
