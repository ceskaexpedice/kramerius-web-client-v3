import { TestBed } from '@angular/core/testing';
import { ModsParserService } from './mods-parser.service';
import { Metadata } from '../models/metadata.model';

/**
 * NDK standards (2025) replace originInfo/publisher with
 * originInfo/agent/namePart + agent/role/roleTerm (kramerius#1168,
 * web-client#144). The client must read both forms, preferring the new one.
 */
describe('ModsParserService publishers: originInfo/agent and legacy publisher', () => {
  let service: ModsParserService;

  beforeEach(() => {
    service = TestBed.inject(ModsParserService);
  });

  function parse(originInfo: string): Promise<Metadata> {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <mods:modsCollection xmlns:mods="http://www.loc.gov/mods/v3">
        <mods:mods>${originInfo}</mods:mods>
      </mods:modsCollection>`;
    return (service as any).parseMods(xml, 'uuid:x', 'full');
  }

  it('reads the legacy <publisher>', async () => {
    const m = await parse(`
      <mods:originInfo>
        <mods:place><mods:placeTerm type="text">Praha</mods:placeTerm></mods:place>
        <mods:publisher>Aventinum</mods:publisher>
        <mods:dateIssued>1934</mods:dateIssued>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.fullDetail())).toEqual(['Praha: Aventinum, 1934']);
  });

  it('reads the new <agent>/<namePart>', async () => {
    const m = await parse(`
      <mods:originInfo eventType="publication">
        <mods:place><mods:placeTerm type="text">Ithaca, NY</mods:placeTerm></mods:place>
        <mods:agent>
          <mods:namePart>Cornell University Press</mods:namePart>
          <mods:role><mods:roleTerm>publisher</mods:roleTerm></mods:role>
        </mods:agent>
        <mods:dateIssued>1999</mods:dateIssued>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.fullDetail())).toEqual(['Ithaca, NY: Cornell University Press, 1999']);
  });

  it('prefers <agent> over <publisher> when both are present', async () => {
    const m = await parse(`
      <mods:originInfo>
        <mods:publisher>Old Name</mods:publisher>
        <mods:agent><mods:namePart>New Name</mods:namePart></mods:agent>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.name)).toEqual(['New Name']);
  });

  it('falls back to <publisher> when <agent> has no name', async () => {
    const m = await parse(`
      <mods:originInfo>
        <mods:publisher>Aventinum</mods:publisher>
        <mods:agent><mods:namePart> </mods:namePart></mods:agent>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.name)).toEqual(['Aventinum']);
  });

  it('yields one publisher per <agent>, sharing place and date', async () => {
    const m = await parse(`
      <mods:originInfo>
        <mods:place><mods:placeTerm type="text">Praha</mods:placeTerm></mods:place>
        <mods:agent><mods:namePart>Melantrich</mods:namePart></mods:agent>
        <mods:agent><mods:namePart>Orbis</mods:namePart></mods:agent>
        <mods:dateIssued>1950</mods:dateIssued>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.fullDetail())).toEqual(['Praha: Melantrich, 1950', 'Praha: Orbis, 1950']);
  });

  it('keeps an originInfo with only place/date as before', async () => {
    const m = await parse(`
      <mods:originInfo>
        <mods:place><mods:placeTerm type="text">Brno</mods:placeTerm></mods:place>
        <mods:dateIssued>1900</mods:dateIssued>
      </mods:originInfo>`);
    expect(m.publishers.map(p => p.fullDetail())).toEqual(['Brno, 1900']);
  });

  it('does not take author <name>/<namePart> as a publisher', async () => {
    const m = await parse(`
      <mods:name type="personal"><mods:namePart>Čapek, Karel</mods:namePart></mods:name>
      <mods:originInfo><mods:dateIssued>1920</mods:dateIssued></mods:originInfo>`);
    expect(m.publishers.map(p => p.name)).toEqual(['']);
  });

  it('reads the mutational-edition mark from the last partName (#131)', async () => {
    const m = await parse(`
      <mods:titleInfo otherType="mutational edition">
        <mods:title>Rudé právo</mods:title>
        <mods:partName>Praha</mods:partName>
        <mods:partName>★★</mods:partName>
      </mods:titleInfo>`);
    expect(m.mutationalEdition).toBe('★★');
  });

  it('leaves mutationalEdition empty for a regular issue', async () => {
    const m = await parse(`<mods:titleInfo><mods:partName>Zvláštní vydání</mods:partName></mods:titleInfo>`);
    expect(m.mutationalEdition).toBe('');
  });

  it('reads the alternative part number of parallel numbering (#130)', async () => {
    const m = await parse(`
      <mods:titleInfo><mods:partNumber>18</mods:partNumber></mods:titleInfo>
      <mods:titleInfo type="alternative"><mods:partNumber>6</mods:partNumber></mods:titleInfo>`);
    expect(m.alternativeNumber).toBe('6');
  });

  it('has no alternative number for a single numbering', async () => {
    const m = await parse(`<mods:titleInfo><mods:partNumber>6 (18)</mods:partNumber></mods:titleInfo>`);
    expect(m.alternativeNumber).toBe('');
  });
});
