import { EnvironmentService } from '../../shared/services/environment.service';
import { ConfigService } from '../config/config.service';
import { UserService } from '../../shared/services/user.service';
import { AnalyticsService } from '../../shared/services/analytics.service';
import { initLicenseConfig } from '../solr/solr-misc';
import { SolrQueryBuilder } from '../solr/solr-query-builder';
import { renderBootError } from './boot-error';
import { CdkSourceStatusService } from '../../shared/services/cdk-source-status.service';

/**
 * APP_INITIALIZER factory.
 * Library routing is handled by the :libCode route prefix and libraryPrefixGuard.
 */
export function initApp(
  envService: EnvironmentService,
  configService: ConfigService,
  userService: UserService,
  analyticsService: AnalyticsService,
  cdkSourceStatus: CdkSourceStatusService,
) {
  return async () => {
    await envService.load();
    try {
      await configService.load();
    } catch (err) {
      renderBootError();
      throw err;
    }
    // Analytics is config-driven (integrations.analytics); a no-op when the
    // instance has not configured a measurement ID.
    analyticsService.init();

    initLicenseConfig(configService);
    SolrQueryBuilder.setConfiguredModels(configService.getConfig().search?.doctypes || []);

    // CDK member libraries can be switched off (outages); know which before the
    // first document picks its source. Fail-open and time-boxed inside init().
    if (configService.isCdk()) {
      await cdkSourceStatus.init();
    }

    // Load the user session AFTER config is applied, so the request targets the
    // configured backend (api.baseUrl) and _licenses is populated before any
    // record renders. Otherwise an early session fetch hits an empty base URL
    // (→ localhost) and every record falsely shows as locked until navigation.
    // A session failure must not block bootstrap.
    try {
      await userService.loadUserData();
    } catch (err) {
      console.warn('initApp: failed to load user session at startup.', err);
    }
  };
}
