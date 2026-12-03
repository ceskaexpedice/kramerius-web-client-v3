import { TestBed } from '@angular/core/testing';
import { PdfSidebarComponent } from './pdf-sidebar.component';
import { PdfService } from '../../services/pdf.service';
import { SearchDebounceService } from '../../services/search-debounce.service';

describe('PdfSidebarComponent', () => {

  let component: PdfSidebarComponent;
  let pdfService: jasmine.SpyObj<PdfService>;

  beforeEach(() => {
    pdfService = jasmine.createSpyObj<PdfService>('PdfService', ['navigateToPage']);
    TestBed.configureTestingModule({
      providers: [
        { provide: PdfService, useValue: pdfService },
        { provide: SearchDebounceService, useValue: { debounce: () => {}, cancel: () => {} } },
      ],
    });
    component = TestBed.runInInjectionContext(() => new PdfSidebarComponent());
  });

  it('opens the typed page: the navigator emits a 0-based index, PDF pages are 1-based', () => {
    // The reader typed 5 into the page navigator.
    component.goToPageIndex(4);

    expect(pdfService.navigateToPage).toHaveBeenCalledWith(5);
  });
});
