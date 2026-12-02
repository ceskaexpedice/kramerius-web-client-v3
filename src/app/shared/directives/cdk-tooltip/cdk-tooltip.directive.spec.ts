import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CdkTooltipDirective } from './cdk-tooltip.directive';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

@Component({
  standalone: true,
  imports: [CdkTooltipDirective],
  template: `<button appCdkTooltip="Zoom in" title="Zoom in" [tooltipShowDelay]="0">+</button>`,
})
class HostComponent {}

describe('CdkTooltipDirective native title', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('button') as HTMLButtonElement;
  }

  it('keeps title in the markup while idle', () => {
    expect(setup().getAttribute('title')).toBe('Zoom in');
  });

  it('removes title while hovered so the browser does not show a second tooltip', () => {
    const btn = setup();
    btn.dispatchEvent(new MouseEvent('mouseenter'));
    expect(btn.hasAttribute('title')).toBe(false);
  });

  it('keeps title parked after a click while the pointer is still over the button', () => {
    const btn = setup();
    btn.dispatchEvent(new MouseEvent('mouseenter'));
    btn.dispatchEvent(new MouseEvent('click'));
    expect(btn.hasAttribute('title')).toBe(false);
  });

  it('restores title on mouseleave', () => {
    const btn = setup();
    btn.dispatchEvent(new MouseEvent('mouseenter'));
    btn.dispatchEvent(new MouseEvent('mouseleave'));
    expect(btn.getAttribute('title')).toBe('Zoom in');
  });

  it('prefers a title re-set by a binding over the parked one', () => {
    const btn = setup();
    btn.dispatchEvent(new MouseEvent('mouseenter'));
    btn.setAttribute('title', 'Zoom out');
    btn.dispatchEvent(new MouseEvent('mouseleave'));
    expect(btn.getAttribute('title')).toBe('Zoom out');
  });
});

describe('CdkTooltipDirective stale state', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideNoopAnimations()] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const dir = fixture.debugElement.children[0].injector.get(CdkTooltipDirective);
    return { btn, dir };
  }

  it('opens again when marked visible with no overlay on screen', async () => {
    const { btn, dir } = setup();
    (dir as any).isTooltipVisible.set(true);
    btn.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise(r => setTimeout(r, 10));
    expect((dir as any).overlayRef?.hasAttached()).toBe(true);
    dir.hideImmediately();
  });
});
