import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { AnalyticsClickTracker } from '@/components/AnalyticsClickTracker';
import { trackAttrs } from '@/lib/analytics';

function events() {
  return (window._paq ?? []).filter((c) => c[0] === 'trackEvent');
}

describe('AnalyticsClickTracker', () => {
  beforeEach(() => {
    window._paq = [];
  });
  afterEach(cleanup);

  it('sends the event declared on a clicked link', () => {
    const { getByText } = render(
      <>
        <AnalyticsClickTracker />
        <a href="#x" {...trackAttrs('Support', 'PayPal', 'nav')}>pay</a>
      </>,
    );
    fireEvent.click(getByText('pay'));
    expect(events()).toEqual([['trackEvent', 'Support', 'PayPal', 'nav']]);
  });

  it('finds the link when a child element is clicked', () => {
    const { getByText } = render(
      <>
        <AnalyticsClickTracker />
        <a href="#x" {...trackAttrs('Preset', 'Download', 'gallery')}><span>inner</span></a>
      </>,
    );
    fireEvent.click(getByText('inner'));
    expect(events()).toEqual([['trackEvent', 'Preset', 'Download', 'gallery']]);
  });

  it('counts a middle click (open in new tab)', () => {
    const { getByText } = render(
      <>
        <AnalyticsClickTracker />
        <a href="#x" {...trackAttrs('Support', 'BuyMeACoffee', 'footer')}>bmac</a>
      </>,
    );
    fireEvent(getByText('bmac'), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(events()).toEqual([['trackEvent', 'Support', 'BuyMeACoffee', 'footer']]);
  });

  it('ignores right clicks and untagged elements', () => {
    const { getByText } = render(
      <>
        <AnalyticsClickTracker />
        <a href="#x" {...trackAttrs('Support', 'PayPal', 'home')}>tagged</a>
        <a href="#y">plain</a>
      </>,
    );
    fireEvent(getByText('tagged'), new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    fireEvent.click(getByText('plain'));
    expect(events()).toEqual([]);
  });

  it('stops listening after unmount', () => {
    const { unmount } = render(<AnalyticsClickTracker />);
    const link = document.createElement('a');
    link.href = '#x';
    for (const [k, v] of Object.entries(trackAttrs('Support', 'PayPal', 'nav'))) link.setAttribute(k, v);
    document.body.appendChild(link);
    unmount();
    fireEvent.click(link);
    expect(events()).toEqual([]);
    link.remove();
  });
});
