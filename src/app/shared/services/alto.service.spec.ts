import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AltoService } from './alto.service';

/**
 * Builds a minimal ALTO document from a list of words laid out on one line.
 * Each word gets a 10px-wide box, spaced 20px apart, so boxes are identifiable
 * by their HPOS (word index * 20).
 */
function altoWith(words: string[]): string {
  const strings = words
    .map((w, i) => `<String CONTENT="${w}" HPOS="${i * 20}" VPOS="100" WIDTH="10" HEIGHT="8"/>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
    <alto><Layout><Page WIDTH="1000" HEIGHT="500"><PrintSpace>
      <TextBlock><TextLine>${strings}</TextLine></TextBlock>
    </PrintSpace></Page></Layout></alto>`;
}

/** Word index each returned box came from, ascending. */
function matchedIndexes(boxes: { x: number }[]): number[] {
  return boxes.map(b => b.x / 20).sort((a, b) => a - b);
}

describe('AltoService', () => {
  let service: AltoService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [AltoService, provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(AltoService);
  });

  describe('reflowOcrText', () => {
    it('joins the scan lines of a paragraph so the text fills the panel', () => {
      expect(service.reflowOcrText('Předplatné pro Praha\ns donáškou\nměsíčně')).toBe('Předplatné pro Praha s donáškou měsíčně');
    });

    it('keeps blank lines as paragraph breaks', () => {
      expect(service.reflowOcrText('Číslo 146\n\nV Praze,\n28. května\r\n  \r\nRočník XXXI')).toBe('Číslo 146\n\nV Praze, 28. května\n\nRočník XXXI');
    });

    it('puts back a word hyphenated at the end of a line', () => {
      expect(service.reflowOcrText('admini-\nstrace a knih-\ntiskárny')).toBe('administrace a knihtiskárny');
    });

    it('leaves a dash at the end of a line alone', () => {
      expect(service.reflowOcrText('Telefon —\nJednotlivé')).toBe('Telefon — Jednotlivé');
      expect(service.reflowOcrText('Praha -\nBrno')).toBe('Praha - Brno');
    });

    it('copes with missing text', () => {
      expect(service.reflowOcrText(null)).toBe('');
    });
  });

  describe('highlightPlainText', () => {
    const joined = (segments: { text: string }[]) => segments.map(s => s.text).join('');
    const hits = (segments: { text: string; match: boolean }[]) =>
      segments.filter(s => s.match).map(s => s.text);

    it('marks a word regardless of case and trailing punctuation', () => {
      const text = 'Zajat Jan Semelka, 28. zppl.\nsemelka';
      const segments = service.highlightPlainText(text, 'Semelka');

      expect(hits(segments)).toEqual(['Semelka,', 'semelka']);
      expect(joined(segments)).toBe(text);
    });

    it('marks a quoted phrase as one segment, only where its words are adjacent', () => {
      const text = 'hájek psal že karel\nhájek přišel, karel ne';
      const segments = service.highlightPlainText(text, '"karel hájek"');

      expect(hits(segments)).toEqual(['karel\nhájek']);
      expect(joined(segments)).toBe(text);
    });

    it('returns the text as one unmatched segment without a query', () => {
      expect(service.highlightPlainText('some text', '')).toEqual([{ text: 'some text', match: false }]);
    });

    it('returns nothing for empty text', () => {
      expect(service.highlightPlainText('', 'karel')).toEqual([]);
    });
  });

  describe('getBoxes with a quoted phrase', () => {
    it('matches only adjacent words in the quoted order', () => {
      // "hájek" appears alone at index 0, the phrase occupies indexes 3 and 4.
      const alto = altoWith(['hájek', 'psal', 'že', 'karel', 'hájek', 'přišel']);

      const boxes = service.getBoxes(alto, '"karel hájek"');

      expect(matchedIndexes(boxes)).toEqual([3, 4]);
    });

    it('does not match the phrase words when they are far apart', () => {
      const alto = altoWith(['karel', 'a', 'jeho', 'přítel', 'hájek']);

      const boxes = service.getBoxes(alto, '"karel hájek"');

      expect(boxes).toEqual([]);
    });

    it('matches a phrase in reversed order as no match', () => {
      const alto = altoWith(['hájek', 'karel']);

      const boxes = service.getBoxes(alto, '"karel hájek"');

      expect(boxes).toEqual([]);
    });

    it('matches every occurrence of the phrase on the page', () => {
      const alto = altoWith(['karel', 'hájek', 'x', 'karel', 'hájek']);

      const boxes = service.getBoxes(alto, '"karel hájek"');

      expect(matchedIndexes(boxes)).toEqual([0, 1, 3, 4]);
    });

    it('ignores punctuation attached to phrase words', () => {
      const alto = altoWith(['(karel', 'hájek),']);

      const boxes = service.getBoxes(alto, '"karel hájek"');

      expect(matchedIndexes(boxes)).toEqual([0, 1]);
    });

    it('matches a single-word quoted term', () => {
      const alto = altoWith(['karel', 'hájek']);

      const boxes = service.getBoxes(alto, '"hájek"');

      expect(matchedIndexes(boxes)).toEqual([1]);
    });
  });

  describe('getBoxes without quotes', () => {
    it('still matches each word independently', () => {
      const alto = altoWith(['karel', 'a', 'jeho', 'přítel', 'hájek']);

      const boxes = service.getBoxes(alto, 'karel hájek');

      expect(matchedIndexes(boxes)).toEqual([0, 4]);
    });

    it('matches a bare single word', () => {
      const alto = altoWith(['karel', 'hájek']);

      const boxes = service.getBoxes(alto, 'hájek');

      expect(matchedIndexes(boxes)).toEqual([1]);
    });
  });

  describe('getBoxes mixing a phrase with loose words', () => {
    it('applies phrase adjacency only to the quoted part', () => {
      // Phrase at 0-1; the loose word "praha" matches wherever it appears.
      const alto = altoWith(['karel', 'hájek', 'v', 'praze', 'praha', 'hájek']);

      const boxes = service.getBoxes(alto, '"karel hájek" praha');

      expect(matchedIndexes(boxes)).toEqual([0, 1, 4]);
    });
  });

  /**
   * Newspaper notices open with a bold run-in title — "(Ruderclub „Bruna".)
   * Die Mitglieder…". When that title fills the first line, the whole notice
   * used to become an <h3> and render bold, both on the page and in a selected
   * area. Only a block that is bold all the way through is a heading.
   */
  describe('getStyledHtml bold lines', () => {
    const line = (vpos: number, words: Array<[string, boolean]>) =>
      `<TextLine HPOS="0" VPOS="${vpos}" WIDTH="300" HEIGHT="20">` +
      words.map(([w, bold], i) =>
        `<String CONTENT="${w}" HPOS="${i * 60}" VPOS="${vpos}" WIDTH="50" HEIGHT="20"${bold ? ' STYLE="bold"' : ''}/>`).join('') +
      `</TextLine>`;
    const alto = (lines: string) => `<?xml version="1.0" encoding="UTF-8"?>
      <alto><Layout><Page WIDTH="1000" HEIGHT="1000"><PrintSpace>
        <TextBlock HPOS="0" VPOS="0" WIDTH="300" HEIGHT="100">${lines}</TextBlock>
      </PrintSpace></Page></Layout></alto>`;

    it('keeps a paragraph whose first line is a bold run-in title, bolding only the title', () => {
      const html = service.getStyledHtml(alto(
        line(0, [['(Ruderclub', true], ['Bruna.)', true]]) +
        line(25, [['Die', false], ['Mitglieder', false]])));

      expect(html).toBe('<p><strong>(Ruderclub</strong> <strong>Bruna.)</strong> Die Mitglieder</p>');
    });

    it('makes a block that is bold throughout a heading', () => {
      const html = service.getStyledHtml(alto(
        line(0, [['Theater,', true], ['Kunst', true]]) +
        line(25, [['und', true], ['Literatur.', true]])));

      expect(html).toBe('<h3>Theater, Kunst und Literatur.</h3>');
    });
  });
});

/**
 * A page can have OCR text without ALTO: `/info` reports `ocr.text` and
 * `ocr.alto` separately, and in a CDK document held by several libraries the
 * same page exists once per source — one copy can have ALTO where another has
 * only the text. Everything that needs the words but not their coordinates must
 * therefore fall back to `/ocr/text` rather than failing.
 */
describe('AltoService OCR fallback', () => {
  let service: AltoService;
  let http: HttpTestingController;

  // TextLine needs its own geometry: both getStyledHtml and getBlocksForReading
  // lay out from the line box, not from the individual String boxes.
  const ALTO = `<?xml version="1.0" encoding="UTF-8"?>
    <alto><Layout><Page WIDTH="1000" HEIGHT="500"><PrintSpace WIDTH="1000" HEIGHT="500">
      <TextBlock HPOS="0" VPOS="100" WIDTH="200" HEIGHT="20">
        <TextLine HPOS="0" VPOS="100" WIDTH="200" HEIGHT="20">
          <String CONTENT="Hello" HPOS="0" VPOS="100" WIDTH="80" HEIGHT="20"/>
          <String CONTENT="world" HPOS="100" VPOS="100" WIDTH="80" HEIGHT="20"/>
        </TextLine>
      </TextBlock>
    </PrintSpace></Page></Layout></alto>`;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [AltoService, provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(AltoService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  describe('fetchPageText', () => {
    it('uses ALTO when the page has it, keeping the styled rendition', () => {
      let result: { text: string; html: string } | undefined;
      service.fetchPageText('uuid:p1').subscribe(r => result = r);

      http.expectOne('/items/uuid:p1/ocr/alto').flush(ALTO);

      expect(result!.text).toContain('Hello');
      expect(result!.html).toBeTruthy();
    });

    it('falls back to /ocr/text when ALTO is missing', () => {
      let result: { text: string; html: string } | undefined;
      service.fetchPageText('uuid:p1').subscribe(r => result = r);

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('Not found', { status: 404, statusText: 'Not Found' });
      http.expectOne('/items/uuid:p1/ocr/text').flush('  plain ocr text  ');

      expect(result!.text).toBe('plain ocr text');
      // No ALTO means no styling to preserve; callers render `text` instead.
      expect(result!.html).toBe('');
    });

    it('does not request the fallback when ALTO succeeds', () => {
      service.fetchPageText('uuid:p1').subscribe();

      http.expectOne('/items/uuid:p1/ocr/alto').flush(ALTO);

      http.expectNone('/items/uuid:p1/ocr/text');
    });

    it('errors when both sources fail, rather than reporting an empty page', () => {
      // A restricted page must not be indistinguishable from one with no OCR.
      let errored = false;
      service.fetchPageText('uuid:p1').subscribe({ error: () => errored = true });

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('nope', { status: 403, statusText: 'Forbidden' });
      http.expectOne('/items/uuid:p1/ocr/text')
        .flush('nope', { status: 403, statusText: 'Forbidden' });

      expect(errored).toBe(true);
    });
  });

  describe('fetchBlocksForReading', () => {
    it('uses ALTO blocks, which carry the geometry the highlight needs', () => {
      let blocks: any[] | undefined;
      service.fetchBlocksForReading('uuid:p1').subscribe(b => blocks = b);

      http.expectOne('/items/uuid:p1/ocr/alto').flush(ALTO);

      expect(blocks!.length).toBeGreaterThan(0);
      expect(blocks![0].width).toBeGreaterThan(0);
    });

    it('splits the fallback text into paragraph blocks with no geometry', () => {
      let blocks: any[] | undefined;
      service.fetchBlocksForReading('uuid:p1').subscribe(b => blocks = b);

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('Not found', { status: 404, statusText: 'Not Found' });
      http.expectOne('/items/uuid:p1/ocr/text')
        .flush('First paragraph\nstill first.\n\nSecond paragraph.');

      expect(blocks!.length).toBe(2);
      expect(blocks![0].text).toBe('First paragraph still first.');
      expect(blocks![1].text).toBe('Second paragraph.');
      // Zero-size blocks are skipped by showTtsHighlight, so reading works and
      // only the on-page highlight is lost.
      expect(blocks![0].width).toBe(0);
      expect(blocks![0].height).toBe(0);
    });

    it('yields no blocks when the fallback text is empty', () => {
      let blocks: any[] | undefined;
      service.fetchBlocksForReading('uuid:p1').subscribe(b => blocks = b);

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('Not found', { status: 404, statusText: 'Not Found' });
      http.expectOne('/items/uuid:p1/ocr/text').flush('   \n\n  ');

      expect(blocks!).toEqual([]);
    });
  });

  describe('with a selected region', () => {
    // Image is 2000x1000, ALTO 1000x500: the region box is scaled by half.
    // [0,180,180,240] in image px → [0,90,90,120] in ALTO, covering only "Hello".
    const region = { box: [0, 180, 180, 240], imageWidth: 2000, imageHeight: 1000 };

    it('reads only the strings inside the region', () => {
      let blocks: any[] | undefined;
      service.fetchBlocksForReading('uuid:p1', region).subscribe(b => blocks = b);

      http.expectOne('/items/uuid:p1/ocr/alto').flush(ALTO);

      expect(blocks!.length).toBe(1);
      expect(blocks![0].text.trim()).toBe('Hello');
    });

    it('yields no blocks for a region without ALTO instead of reading the whole page', () => {
      let blocks: any[] | undefined;
      service.fetchBlocksForReading('uuid:p1', region).subscribe(b => blocks = b);

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('Not found', { status: 404, statusText: 'Not Found' });

      http.expectNone('/items/uuid:p1/ocr/text');
      expect(blocks!).toEqual([]);
    });

    it('fetchRegionText returns only the text inside the region, with its formatting', () => {
      let result: { text: string; html: string } | undefined;
      service.fetchRegionText('uuid:p1', region).subscribe(r => result = r);

      http.expectOne('/items/uuid:p1/ocr/alto').flush(ALTO);

      expect(result!.text).toBe('Hello');
      expect(result!.html).toBe('<p>Hello</p>');
    });

    it('fetchRegionText is empty without ALTO', () => {
      let result: { text: string; html: string } | undefined;
      service.fetchRegionText('uuid:p1', region).subscribe(r => result = r);

      http.expectOne('/items/uuid:p1/ocr/alto')
        .flush('Not found', { status: 404, statusText: 'Not Found' });

      http.expectNone('/items/uuid:p1/ocr/text');
      expect(result).toEqual({ text: '', html: '' });
    });
  });
});
