import { ModelBadgeComponent } from './model-badge.component';

/** Badge of multi-volume works (#136). */
describe('ModelBadgeComponent multi-volume labels', () => {
  const badge = (props: Partial<ModelBadgeComponent>) => Object.assign(new ModelBadgeComponent(), props);

  it('labels the title of a multi-volume work in plural with its volume count', () => {
    expect(badge({ model: 'monograph' as any, monographUnitCount: 3 }).getLabelKey()).toBe('monograph-multivolume-label');
    expect(badge({ model: 'sheetmusic' as any, monographUnitCount: 2 }).getLabelKey()).toBe('sheetmusic-multivolume-label');
    expect(badge({ model: 'map' as any, monographUnitCount: 2 }).shouldShowCount()).toBeTrue();
  });

  it('keeps single-volume sheet music / maps as they were', () => {
    const b = badge({ model: 'map' as any, monographUnitCount: 0 });
    expect(b.getLabelKey()).toBe('map');
    expect(b.shouldShowCount()).toBeFalse();
  });

  it('labels a same-model volume like a monograph unit ("Díl (2/n)")', () => {
    const b = badge({ model: 'sheetmusic' as any, parentModel: 'sheetmusic', partNumber: 2, showUnitDetails: true });
    expect(b.isMonographUnit()).toBeTrue();
    expect(b.getLabelKey()).toBe('monographunit');
    expect(b.getUnitCountLabel()).toBe('2/n');
    expect(b.getTooltipKey()).toBe('model-badge.tooltip.multivolume-part');
  });
});
