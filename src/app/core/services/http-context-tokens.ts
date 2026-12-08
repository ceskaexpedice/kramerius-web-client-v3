import { HttpContextToken } from '@angular/common/http';

/**
 * Context token to skip global error handling in the error interceptor.
 * Use this when you want to handle errors locally in your component.
 */
export const SKIP_ERROR_INTERCEPTOR = new HttpContextToken<boolean>(() => false);

/**
 * Context token to bypass the localStorage response cache (simpleCacheInterceptor)
 * for a single request whose answer must be fresh, e.g. after an admin change.
 */
export const SKIP_CACHE = new HttpContextToken<boolean>(() => false);
