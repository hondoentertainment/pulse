// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VenueCoverPhoto } from '@/components/VenueCoverPhoto';

describe('VenueCoverPhoto', () => {
  it('reserves a 2:1 box and prioritizes a real cover for LCP', () => {
    const { container } = render(
      <VenueCoverPhoto venue={{ imageUrl: 'https://cdn.example.com/chapel.jpg' }} />
    );
    const frame = container.querySelector('div');
    expect(frame?.className).toContain('aspect-[2/1]');
    const img = screen.getByRole('presentation');
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/chapel.jpg');
    expect(img).toHaveAttribute('width', '800');
    expect(img).toHaveAttribute('height', '400');
    expect(img).toHaveAttribute('fetchpriority', 'high');
  });

  it('renders nothing when the venue has no photo', () => {
    const { container } = render(<VenueCoverPhoto venue={{ name: 'The Chapel' }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
