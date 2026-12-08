import { signal } from '@angular/core';
import { coverAndContentUnlockedPids } from './cover-and-content-rule';
import { DetailViewService } from './detail-view.service';

/**
 * Issue #121: in a locked document the cover, title page and table of contents are
 * opened by the backend's "cover and content" runtime license, but only page info
 * (one request per page) says so. The configured rule lets the client show them as
 * unlocked up front; the backend's answer for an opened page still wins.
 */
describe('coverAndContentUnlockedPids', () => {
  const rule = {
    pageTypes: ['frontCover', 'titlePage', 'tableOfContents', 'frontJacket'],
    rootModels: ['monograph'],
    excludedSources: ['kkp', 'nulk'],
  };
  const pages = [
    { pid: 'cover', 'page.type': 'frontCover' },
    { pid: 'sheet', 'page.type': 'frontEndSheet' },
    { pid: 'title', 'page.type': 'titlePage' },
    { pid: 'p1', 'page.type': 'normalPage' },
    { pid: 'toc', 'page.type': 'tableOfContents' },
    { pid: 'untyped' },
  ];
  const monograph = { rootModel: 'monograph', cdkCollections: ['knav'] };

  it('opens the configured page types of a monograph', () => {
    expect([...coverAndContentUnlockedPids(rule, monograph, pages, null)])
      .toEqual(['cover', 'title', 'toc']);
  });

  it('matches page types regardless of case (libraries spell them differently)', () => {
    const mixed = [
      { pid: 'cover', 'page.type': 'FrontCover' },
      { pid: 'title', 'page.type': 'TitlePage' },
      { pid: 'p1', 'page.type': 'NormalPage' },
    ];
    expect([...coverAndContentUnlockedPids(rule, monograph, mixed, null)]).toEqual(['cover', 'title']);
  });

  it('does nothing without a rule (backend that does not open covers)', () => {
    expect(coverAndContentUnlockedPids(null, monograph, pages, null).size).toBe(0);
  });

  it('does nothing for a title type the rule does not cover', () => {
    const periodical = { rootModel: 'periodical', cdkCollections: ['knav'] };
    expect(coverAndContentUnlockedPids(rule, periodical, pages, null).size).toBe(0);
  });

  it('does nothing for a document from an excluded member library', () => {
    const fromKkp = { rootModel: 'monograph', cdkCollections: ['kkp'] };
    expect(coverAndContentUnlockedPids(rule, fromKkp, pages, null).size).toBe(0);
  });

  it('follows the selected member library when the document has several', () => {
    const shared = { rootModel: 'monograph', cdkCollections: ['knav', 'kkp'] };
    expect(coverAndContentUnlockedPids(rule, shared, pages, 'knav').size).toBe(3);
    expect(coverAndContentUnlockedPids(rule, shared, pages, 'kkp').size).toBe(0);
  });

  it('stays locked when several libraries hold it, none is selected and one is excluded', () => {
    const shared = { rootModel: 'monograph', cdkCollections: ['knav', 'kkp'] };
    expect(coverAndContentUnlockedPids(rule, shared, pages, null).size).toBe(0);
  });
});

describe('DetailViewService page locks with the cover-and-content rule', () => {
  // Built without the injector (see detail-view.license-actions.spec.ts): only the
  // signals isPageLocked / isPageUnlocked read are seeded.
  function serviceWith(ruleUnlocked: string[], known: [string, boolean][] = []): DetailViewService {
    const service = Object.create(DetailViewService.prototype) as DetailViewService;
    (service as any).isDocumentAccessDenied = signal(true);
    (service as any)._pageAccessMap = signal(new Map(known));
    (service as any)._ruleUnlockedPids = signal(new Set(ruleUnlocked));
    return service;
  }

  it('shows a page the rule opens as unlocked before it is opened', () => {
    const service = serviceWith(['cover']);
    expect(service.isPageUnlocked('cover')).toBeTrue();
    expect(service.isPageLocked('cover')).toBeFalse();
    expect(service.isPageLocked('p1')).toBeTrue();
  });

  it('lets the backend answer override the rule', () => {
    const service = serviceWith(['cover'], [['cover', false], ['p1', true]]);
    expect(service.isPageLocked('cover')).toBeTrue();
    expect(service.isPageUnlocked('p1')).toBeTrue();
  });

  it('re-locks a page once page info names no license', () => {
    const service = serviceWith(['cover']);
    service.markPageAsInaccessible('cover');
    expect(service.isPageLocked('cover')).toBeTrue();
  });

  it('shows no lock state at all when the document itself is accessible', () => {
    const service = serviceWith(['cover']);
    (service as any).isDocumentAccessDenied = signal(false);
    expect(service.isPageLocked('p1')).toBeFalse();
    expect(service.isPageUnlocked('cover')).toBeFalse();
  });
});
