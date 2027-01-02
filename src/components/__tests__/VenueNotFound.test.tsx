// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VenueNotFound } from '@/components/VenueNotFound';

describe('VenueNotFound', () => {
  it('offers a 44px path back to the map', () => {
    const onBack = vi.fn();
    render(<VenueNotFound onBack={onBack} />);
    const back = screen.getByRole('button', { name: 'Back to map' });
    expect(back.className).toContain('min-h-11');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
