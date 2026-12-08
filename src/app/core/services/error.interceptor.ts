import { inject } from '@angular/core';
import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError } from 'rxjs/operators';
import { throwError } from 'rxjs';
import { APP_ROUTES_ENUM } from '../../app.routes';
import { ErrorDialogService } from '../../shared/services/error-dialog.service';
import { SKIP_ERROR_INTERCEPTOR } from './http-context-tokens';
import { CdkSourceStatusService } from '../../shared/services/cdk-source-status.service';
import { ToastService } from '../../shared/services/toast.service';
import { TranslateService } from '@ngx-translate/core';

/** Body of the CDK `503` for a member library that is switched off. */
function disabledSourceOf(error: HttpErrorResponse): string | null {
  const body = error.error;
  return error.status === 503 && body?.code === 'source_disabled' && typeof body.source === 'string'
    ? body.source
    : null;
}

// Several reader requests fail at once when a library goes down; tell once.
const notified = new Set<string>();

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const errorDialogService = inject(ErrorDialogService);
  const sourceStatus = inject(CdkSourceStatusService);
  const toast = inject(ToastService);
  const translate = inject(TranslateService);

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // A CDK member library is switched off (outage). Not a server failure, and
      // handled even for requests that skip the generic handling below:
      // remember it so it is no longer offered or picked (the status service also
      // moves the open document off it).
      const disabledSource = disabledSourceOf(error);
      if (disabledSource) {
        sourceStatus.markDisabled(disabledSource);
        if (!notified.has(disabledSource)) {
          notified.add(disabledSource);
          toast.show(translate.instant('cdk.source-disabled', { source: disabledSource.toUpperCase() }), null, 8000);
        }
        return throwError(() => error);
      }

      // Skip error handling if requested
      if (req.context.get(SKIP_ERROR_INTERCEPTOR)) {
        return throwError(() => error);
      }

      // Handle server errors (5xx) - show dialog instead of navigating
      if (error.status >= 500 && error.status < 600) {
        errorDialogService.openServerErrorDialog();
      }

      // Handle network errors and CORS issues (status 0)
      if (error.status === 0) {
        errorDialogService.openServerErrorDialog();
      }

      // Handle not found errors (404) - show 404 page without changing URL
      if (error.status === 404) {
        router.navigate([APP_ROUTES_ENUM.NOT_FOUND], { skipLocationChange: true });
      }

      return throwError(() => error);
    })
  );
};
