// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// next/navigation stand-in: the URL is a mutable query string; replace()
// records the navigation and updates it like the real router would.
let query = '';
const replace = vi.fn((url: string) => {
  query = url.split('?')[1] ?? '';
});
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => new URLSearchParams(query),
}));

import { LoanFilters } from '@/components/loans/loan-filters';

const typeSlowly = async (input: HTMLElement, text: string, gapMs: number) => {
  let value = (input as HTMLInputElement).value;
  for (const ch of text) {
    value += ch;
    fireEvent.change(input, { target: { value } });
    await act(async () => {
      vi.advanceTimersByTime(gapMs);
    });
  }
};
const settle = (ms = 300) => act(async () => {
  vi.advanceTimersByTime(ms);
});
const provider = () => screen.getByPlaceholderText('e.g. Aurora');

describe('LoanFilters debouncing (300 ms)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    query = '';
    replace.mockClear();
    push.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('does not navigate on mount, even with filters already in the URL', async () => {
    query = 'minScore=700&search=aurora';
    render(<LoanFilters />);
    await settle(1000);
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('navigates once, with the final value, after typing stops for 300 ms', async () => {
    render(<LoanFilters />);
    await typeSlowly(provider(), 'aurora', 120); // every gap < 300 ms
    expect(replace).not.toHaveBeenCalled();
    await settle(300);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenLastCalledWith('/products?search=aurora', { scroll: false });
  });

  it('does not fire before 300 ms of inactivity', async () => {
    render(<LoanFilters />);
    fireEvent.change(provider(), { target: { value: 'a' } });
    await settle(299);
    expect(replace).not.toHaveBeenCalled();
    await settle(1);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('does not navigate again after its own navigation updates the URL', async () => {
    const { rerender } = render(<LoanFilters />);
    fireEvent.change(provider(), { target: { value: 'granite' } });
    await settle();
    rerender(<LoanFilters />); // searchParams now reflect the new URL
    await settle(1000);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('combines all four criteria in one URL', async () => {
    render(<LoanFilters />);
    fireEvent.change(provider(), { target: { value: 'aurora' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 750'), { target: { value: '720' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 25000'), { target: { value: '45000' } });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '12' } });
    await settle();
    expect(replace).toHaveBeenCalledTimes(1);
    const params = Object.fromEntries(new URLSearchParams(query));
    expect(params).toEqual({ search: 'aurora', minScore: '720', minIncome: '45000', maxApr: '12' });
  });

  it('collapses a rapid slider drag into one request', async () => {
    render(<LoanFilters />);
    const slider = screen.getByRole('slider');
    for (let apr = 19.5; apr >= 12; apr -= 0.5) {
      fireEvent.change(slider, { target: { value: String(apr) } });
      await settle(40);
    }
    await settle();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(query).get('maxApr')).toBe('12');
  });

  it('ends on the latest input, never a stale one', async () => {
    render(<LoanFilters />);
    await typeSlowly(provider(), 'au', 100);
    await settle(); // pause → request for "au"
    await typeSlowly(provider(), 'rora', 100);
    await settle();
    expect(replace).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenLastCalledWith('/products?search=aurora', { scroll: false });
  });

  it('Clear resets to /products with a single navigation', async () => {
    query = 'search=aurora&minScore=700';
    render(<LoanFilters />);
    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    await settle();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenLastCalledWith('/products', { scroll: false });
  });
});
