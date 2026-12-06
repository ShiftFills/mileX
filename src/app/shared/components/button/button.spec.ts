import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Button } from './button';

describe('Button', () => {
  let component: Button;
  let fixture: ComponentFixture<Button>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Button],
    }).compileComponents();

    fixture = TestBed.createComponent(Button);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('forwards clicks from its native button', () => {
    let clicked = false;
    component.clicked.subscribe(() => (clicked = true));
    fixture.nativeElement.querySelector('button').click();
    expect(clicked).toBe(true);
  });

  it('applies the requested button type and disabled state', () => {
    fixture.componentRef.setInput('type', 'submit');
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.type).toBe('submit');
    expect(button.disabled).toBe(true);
  });

  // CHANGED (new)
  it('reads as disabled with disabledInteractive but still reports its clicks', () => {
    let clicks = 0;
    component.clicked.subscribe(() => clicks++);
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.hasAttribute('aria-disabled')).toBe(false);

    fixture.componentRef.setInput('disabledInteractive', true);
    fixture.detectChanges();
    button.click();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(clicks).toBe(1);
  });

  it('applies the compact size without changing the small size class', () => {
    fixture.componentRef.setInput('size', 'compact');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('btn--compact');
    expect(button.classList).not.toContain('btn-sm');
  });

  it('applies the danger variant', () => {
    fixture.componentRef.setInput('variant', 'danger');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.classList).toContain('btn--danger');
  });
});
