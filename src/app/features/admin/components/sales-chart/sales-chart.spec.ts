import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SalesChart } from './sales-chart';

describe('SalesChart', () => {
  let fixture: ComponentFixture<SalesChart>;
  let root: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SalesChart] }).compileComponents();
    fixture = TestBed.createComponent(SalesChart);
    fixture.componentRef.setInput('points', [
      { label: 'Jan', value: 20, amount: '₹1', change: '+1%' },
      { label: 'Feb', value: 60, amount: '₹2', change: '-2%' },
      { label: 'Mar', value: 40, amount: '₹3', change: '+3%' },
    ]);
    fixture.componentRef.setInput('axis', ['₹100K', '₹0']);
    fixture.componentRef.setInput('defaultIndex', 2);
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  });

  it('shows the default period in the tooltip and moves it on hover', async () => {
    expect(root.querySelector('.sales-chart__tip')?.textContent).toContain('Mar, 2026');
    (root.querySelectorAll('.sales-chart__hit')[1] as HTMLElement).dispatchEvent(new Event('mouseenter'));
    await fixture.whenStable();
    expect(root.querySelector('.sales-chart__tip')?.textContent).toContain('Feb, 2026');
    expect(root.querySelector('.sales-chart__tip em')?.classList.contains('is-negative')).toBe(true);
  });

  it('draws one smooth path through every point', () => {
    const line = root.querySelector('.sales-chart__line')?.getAttribute('d') ?? '';
    expect(line.startsWith('M 0 80')).toBe(true);
    expect(line.match(/C/g)?.length).toBe(2);
  });

  // CHANGED (new): the dashboard API's periods (dates, any number of them, the first without a change).
  it('shows a point\'s own period and leaves out the change badge when there is none', async () => {
    fixture.componentRef.setInput('points', [{ label: '02 Dec', period: '02 Dec, 2026', value: 50, amount: '₹2,000', change: '' }]);
    fixture.componentRef.setInput('defaultIndex', 0);
    await fixture.whenStable();

    expect(root.querySelector('.sales-chart__tip-period')?.textContent?.trim()).toBe('02 Dec, 2026');
    expect(root.querySelector('.sales-chart__tip em')).toBeNull();
    // A single period: a level line, its point in the middle.
    expect(root.querySelector('.sales-chart__line')?.getAttribute('d')).toBe('M 0 50 L 100 50');
    expect((root.querySelector('.sales-chart__dot') as HTMLElement).style.left).toBe('50%');
  });

  it('names every few periods when there are many, and always the highlighted one, never crowded', async () => {
    const points = Array.from({ length: 30 }, (_, index) => ({
      label: `${index + 1}`, value: index, amount: `₹${index}`, change: '',
    }));
    fixture.componentRef.setInput('points', points);
    fixture.componentRef.setInput('defaultIndex', 29);
    await fixture.whenStable();

    const labels = (): (string | undefined)[] =>
      Array.from(root.querySelectorAll('.sales-chart__months span')).map((label) => label.textContent?.trim());
    // Every 5th period; "26" would sit right beside the highlighted "30".
    expect(labels()).toEqual(['1', '6', '11', '16', '21', '30']);
    expect(root.querySelectorAll('.sales-chart__hit').length).toBe(30);

    (root.querySelectorAll('.sales-chart__hit')[12] as HTMLElement).dispatchEvent(new Event('mouseenter'));
    await fixture.whenStable();
    expect(labels()).toEqual(['1', '6', '13', '21', '26']);
  });
});
