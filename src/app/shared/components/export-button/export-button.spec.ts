import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExportButton } from './export-button';

describe('ExportButton', () => {
  let component: ExportButton;
  let fixture: ComponentFixture<ExportButton>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExportButton],
    }).compileComponents();

    fixture = TestBed.createComponent(ExportButton);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // CHANGED (new)
  it('emits exported on click, and shows a busy, disabled button while loading', async () => {
    const button = (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    const exported = vi.fn();
    component.exported.subscribe(exported);

    button.click();
    expect(exported).toHaveBeenCalledOnce();
    expect(button.getAttribute('aria-busy')).toBeNull();

    fixture.componentRef.setInput('loading', true);
    fixture.componentRef.setInput('label', 'Exporting…');
    await fixture.whenStable();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toContain('Exporting…');
    button.click();
    expect(exported).toHaveBeenCalledOnce();
  });
});
