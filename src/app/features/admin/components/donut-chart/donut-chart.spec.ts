// CHANGED (new): the Order Status donut with the dashboard API's statuses, some of which can be 0%.
import { TestBed } from '@angular/core/testing';
import { DonutChart } from './donut-chart';

describe('DonutChart', () => {
  it('draws a segment for every slice with a share and keeps 0% slices in the legend only', async () => {
    await TestBed.configureTestingModule({ imports: [DonutChart] }).compileComponents();
    const fixture = TestBed.createComponent(DonutChart);
    fixture.componentRef.setInput('slices', [
      { label: 'Delivered', percent: 75, color: '#fed605' },
      { label: 'Cancelled', percent: 0, color: '#f0486b' },
      { label: 'Confirmed', percent: 25, color: '#257de0' },
    ]);
    fixture.componentRef.setInput('caption', 'Total');
    fixture.componentRef.setInput('value', '4');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const strokes = Array.from(root.querySelectorAll('.donut__segment')).map((segment) => segment.getAttribute('stroke'));
    expect(strokes).toEqual(['#fed605', '#257de0']);
    const legend = Array.from(root.querySelectorAll('.donut-legend li')).map((item) => [
      item.querySelector('span')?.textContent?.trim(),
      item.querySelector('strong')?.textContent?.trim(),
    ]);
    expect(legend).toEqual([['Delivered', '75%'], ['Cancelled', '0%'], ['Confirmed', '25%']]);
    expect(root.querySelector('.donut__value')?.textContent?.trim()).toBe('4');
  });
});
