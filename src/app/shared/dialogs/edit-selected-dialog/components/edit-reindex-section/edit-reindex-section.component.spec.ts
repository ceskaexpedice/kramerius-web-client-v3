import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EditReindexSectionComponent, ReindexSectionData } from './edit-reindex-section.component';

describe('EditReindexSectionComponent', () => {

  let fixture: ComponentFixture<EditReindexSectionComponent>;
  let emitted: ReindexSectionData[];

  const radioInputs = () =>
    Array.from(fixture.nativeElement.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EditReindexSectionComponent, TranslateModule.forRoot()],
    }).compileComponents();

    fixture = TestBed.createComponent(EditReindexSectionComponent);
    emitted = [];
    fixture.componentInstance.dataChange.subscribe(d => emitted.push(d));
    fixture.componentRef.setInput('selectedIds', ['uuid:a']);
    fixture.detectChanges();
  });

  it('sends the scope the admin picked', async () => {
    radioInputs()[1].click(); // "object and children"
    fixture.detectChanges();

    expect(emitted.at(-1)?.scope).toBe('object-and-children');

    radioInputs()[0].click(); // back to "object only"
    fixture.detectChanges();

    expect(emitted.at(-1)?.scope).toBe('object');
  });
});
