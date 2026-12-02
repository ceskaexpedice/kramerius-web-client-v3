import { SelectedTagsComponent } from './selected-tags.component';

describe('SelectedTagsComponent', () => {
  let component: SelectedTagsComponent;

  beforeEach(() => {
    component = new SelectedTagsComponent();
  });

  it('shows the whole value of a filter whose value contains a colon', () => {
    expect(component.getFieldName('keywords:Praha: dějiny')).toBe('keywords');
    expect(component.getValue('keywords:Praha: dějiny')).toBe('Praha: dějiny');
    expect(component.getOriginalValue('keywords:Praha: dějiny')).toBe('Praha: dějiny');
  });

  it('still truncates long values', () => {
    component.maxTagLength = 10;
    expect(component.getValue('keywords:a:bcdefghijkl')).toBe('a:bcdef...');
  });
});
