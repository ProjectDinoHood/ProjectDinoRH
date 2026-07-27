import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OperationalAlertCards } from './operational-alerts.js';

afterEach(cleanup);

describe('operational alert cards', () => {
  it('renders qualified public provenance without action controls', () => {
    render(
      <OperationalAlertCards
        alerts={[
          {
            id: 'alert:code:synthetic',
            networkId: 'network:synthetic',
            assetId: 'asset:synthetic',
            type: 'code',
            severity: 'critical',
            status: 'open',
            evidenceEventId: 'event:synthetic',
            openedAt: '2026-07-14T11:00:00.000Z'
          }
        ]}
      />
    );

    expect(
      screen.getByRole('article', { name: 'critical Contract code alert' })
    ).toHaveTextContent('Derived by PROJECT DINO');
    expect(screen.getByText('event:synthetic')).toBeInTheDocument();
    expect(screen.getByText('14 Jul 2026, 11:00 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T11:00:00.000Z'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
