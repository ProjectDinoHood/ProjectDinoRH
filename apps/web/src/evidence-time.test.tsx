import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EvidenceTime, formatEvidenceTime } from './evidence-time.js';

afterEach(cleanup);

describe('evidence time', () => {
  it('formats UTC deterministically and preserves the source value', () => {
    const value = '2026-07-13T00:05:00.000Z';

    render(<EvidenceTime label="Observed" value={value} />);

    expect(formatEvidenceTime(value)).toBe('13 Jul 2026, 00:05 UTC');
    expect(screen.getByText('13 Jul 2026, 00:05 UTC')).toHaveAttribute(
      'datetime',
      value
    );
  });

  it('pads contract-valid years to four digits', () => {
    expect(formatEvidenceTime('0001-01-01T00:00:00.000Z')).toBe(
      '01 Jan 0001, 00:00 UTC'
    );
  });

  it('renders an explicit null observation without an invalid time element', () => {
    const { container } = render(
      <EvidenceTime label="Observed" value={null} />
    );

    expect(
      screen.getByText('Observation time unavailable')
    ).toBeInTheDocument();
    expect(container.querySelector('time')).toBeNull();
  });

  it('renders an as-of contract time semantically', () => {
    const value = '2026-07-14T02:30:00.000Z';

    render(<EvidenceTime label="As of" value={value} />);

    expect(screen.getByText('14 Jul 2026, 02:30 UTC')).toHaveAttribute(
      'datetime',
      value
    );
    expect(screen.getByText(/As of/)).toBeInTheDocument();
  });
});
