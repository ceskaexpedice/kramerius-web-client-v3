import { renderScale, uiZoom } from './ui-zoom';

describe('renderScale', () => {
  let host: HTMLElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => host.remove());

  it('equals the UI zoom for an untransformed element', () => {
    host.innerHTML = '<div style="width: 400px"></div>';
    const el = host.firstElementChild as HTMLElement;
    expect(renderScale(el)).toBeCloseTo(uiZoom(), 3);
  });

  // A Material dialog opens from scale(0.8): dividing a rect by the UI zoom
  // alone measured its content 20 % too small.
  it('includes a scale transform on an ancestor', () => {
    host.innerHTML = '<div style="transform: scale(0.8); transform-origin: 0 0"><div style="width: 400px; height: 200px"></div></div>';
    const el = host.firstElementChild!.firstElementChild as HTMLElement;
    const scale = renderScale(el);
    expect(scale).toBeCloseTo(0.8 * uiZoom(), 3);
    expect(el.getBoundingClientRect().height / scale).toBeCloseTo(200, 1);
  });

  it('falls back to the UI zoom for an element without layout', () => {
    host.innerHTML = '<div style="display: none"></div>';
    expect(renderScale(host.firstElementChild as HTMLElement)).toBe(uiZoom());
  });
});
