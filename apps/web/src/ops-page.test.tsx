import type { NetworkStatus } from '@project-dino/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpsPage } from './ops-page.js';

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <OpsPage />
    </QueryClientProvider>
  );
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

function stubNetwork(
  status: NetworkStatus['status'],
  providerAgreement: NetworkStatus['providerAgreement'],
  alerts: unknown[] = []
) {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation((input) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            requestUrl(input).endsWith('/alerts')
              ? {
                  data: alerts,
                  asOf: '2026-07-13T01:30:00.000Z'
                }
              : {
                  networkName: 'Synthetic EVM',
                  chainId: 31337,
                  status,
                  latestObservedBlock: 100,
                  providerAgreement,
                  accessEnabled: false,
                  checkedAt: '2026-07-13T01:15:00.000Z'
                }
          ),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
    )
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const networkStatusCases: Array<[NetworkStatus['status'], string]> = [
  ['healthy', 'Observation providers report a healthy network state.'],
  [
    'degraded',
    'Network observation is degraded; displayed data may be incomplete or delayed.'
  ],
  ['unavailable', 'Network observation is unavailable.']
];

const providerAgreementCases: Array<
  [NetworkStatus['providerAgreement'], string]
> = [
  ['agreed', 'Configured providers agree on the displayed observation.'],
  [
    'disputed',
    'Configured providers disagree; the conflict remains unresolved.'
  ],
  ['unknown', 'Provider agreement has not been established.']
];

describe('operations evidence qualification', () => {
  it('preserves degraded and disputed state with its check time', async () => {
    stubNetwork('degraded', 'disputed');

    renderPage();

    expect(await screen.findByText('Synthetic EVM')).toBeInTheDocument();
    expect(
      screen.getByText('Chain ID', { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent('31337');
    expect(
      screen.getByText(
        'Network observation is degraded; displayed data may be incomplete or delayed.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Configured providers disagree; the conflict remains unresolved.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('13 Jul 2026, 01:15 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-13T01:15:00.000Z'
    );
    expect(screen.getByText('Disabled', { exact: true })).toBeInTheDocument();
  });

  it.each(networkStatusCases)(
    'renders the %s network qualification',
    async (status, explanation) => {
      stubNetwork(status, 'agreed');
      renderPage();

      expect(await screen.findByText(explanation)).toBeInTheDocument();
    }
  );

  it.each(providerAgreementCases)(
    'renders the %s provider qualification',
    async (providerAgreement, explanation) => {
      stubNetwork('healthy', providerAgreement);
      renderPage();

      expect(await screen.findByText(explanation)).toBeInTheDocument();
    }
  );

  it('renders unconfigured network identity without inference', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              requestUrl(input).endsWith('/alerts')
                ? {
                    data: [],
                    asOf: '2026-07-14T04:30:00.000Z'
                  }
                : {
                    networkName: null,
                    chainId: null,
                    status: 'unavailable',
                    latestObservedBlock: null,
                    providerAgreement: 'unknown',
                    accessEnabled: false,
                    checkedAt: '2026-07-14T04:15:00.000Z'
                  }
            ),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        )
      )
    );

    renderPage();

    const networkLabel = await screen.findByText('Network', {
      selector: 'dt'
    });
    expect(networkLabel.nextElementSibling).toHaveTextContent('Not configured');
    expect(
      screen.getByText('Chain ID', { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent('Not configured');
    expect(screen.getByText('Not observed')).toBeInTheDocument();
    expect(screen.getByText('unknown', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('14 Jul 2026, 04:15 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T04:15:00.000Z'
    );
  });

  it('renders source-qualified alerts without acknowledgement controls', async () => {
    stubNetwork('degraded', 'disputed', [
      {
        id: 'alert:provider:synthetic',
        networkId: 'network:synthetic',
        assetId: null,
        type: 'provider',
        severity: 'warning',
        status: 'open',
        evidenceEventId: null,
        openedAt: '2026-07-13T01:20:00.000Z'
      }
    ]);

    renderPage();

    expect(
      await screen.findByRole('article', {
        name: 'warning Provider agreement alert'
      })
    ).toHaveTextContent('Network-level');
    expect(screen.getByText('Derived by PROJECT DINO')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('does not treat an unavailable alert store as an all-clear state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) =>
        Promise.resolve(
          requestUrl(input).endsWith('/alerts')
            ? new Response(
                JSON.stringify({ error: 'alert_store_not_configured' }),
                { status: 503 }
              )
            : new Response(
                JSON.stringify({
                  networkName: null,
                  chainId: null,
                  status: 'unavailable',
                  latestObservedBlock: null,
                  providerAgreement: 'unknown',
                  accessEnabled: false,
                  checkedAt: '2026-07-14T04:15:00.000Z'
                }),
                { status: 200 }
              )
        )
      )
    );

    renderPage();

    expect(
      await screen.findByText(
        'Operational alerts are unavailable. Do not infer a clear state.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'No open operational alerts were returned for this view.'
      )
    ).not.toBeInTheDocument();
  });
});
