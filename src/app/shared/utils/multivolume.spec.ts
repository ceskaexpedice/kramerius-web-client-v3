import { canHaveVolumes, hasVolumes, isVolume, isVolumeOfRoot, volumeModelOf } from './multivolume';

/** Multi-volume sheet music, maps and graphics (#136): volumes share the title's model. */
describe('multivolume', () => {
  it('knows which models can be multi-volume', () => {
    ['monograph', 'sheetmusic', 'map', 'graphic'].forEach(m => expect(canHaveVolumes(m)).withContext(m).toBeTrue());
    ['periodical', 'soundrecording', 'convolute', undefined].forEach(m => expect(canHaveVolumes(m)).withContext(String(m)).toBeFalse());
  });

  it('maps the title model to its volume model', () => {
    expect(volumeModelOf('monograph')).toBe('monographunit');
    expect(volumeModelOf('sheetmusic')).toBe('sheetmusic');
    expect(volumeModelOf('map')).toBe('map');
    expect(volumeModelOf('periodical')).toBeNull();
  });

  it('detects volumes among the children', () => {
    expect(hasVolumes('sheetmusic', [{ model: 'sheetmusic' }])).toBeTrue();
    expect(hasVolumes('map', [{ model: 'page' }, { model: 'map' }])).toBeTrue();
    expect(hasVolumes('monograph', [{ model: 'monographunit' }])).toBeTrue();
    expect(hasVolumes('sheetmusic', [{ model: 'page' }])).toBeFalse();
    expect(hasVolumes('monograph', [{ model: 'monograph' }])).toBeFalse();
    expect(hasVolumes('graphic', null)).toBeFalse();
  });

  it('recognises a volume by its parent model', () => {
    expect(isVolume('monographunit', 'monograph')).toBeTrue();
    expect(isVolume('sheetmusic', 'sheetmusic')).toBeTrue();
    expect(isVolume('sheetmusic', undefined)).toBeFalse();
    expect(isVolume('map', 'collection')).toBeFalse();
  });

  it('recognises a volume by its root, never the root itself', () => {
    expect(isVolumeOfRoot('sheetmusic', 'sheetmusic', 'uuid:vol', 'uuid:root')).toBeTrue();
    expect(isVolumeOfRoot('sheetmusic', 'sheetmusic', 'uuid:root', 'uuid:root')).toBeFalse();
    expect(isVolumeOfRoot('map', 'convolute', 'uuid:m', 'uuid:root')).toBeFalse();
    expect(isVolumeOfRoot('monographunit', 'monograph', 'uuid:u', 'uuid:root')).toBeTrue();
  });
});
