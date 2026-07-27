import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessInvitationPage } from './access-invitation-page.js';

const lookupId = `lookup_${'a'.repeat(43)}`;
const invitation = {
  invitationId: 'invitation:synthetic:access-ui:1',
  handoffId: 'handoff:synthetic:access-ui:1',
  tenantId: 'tenant:synthetic:access-ui:1',
  partnerId: 'partner:synthetic:access-ui:1',
  offeringId: 'offering:synthetic:access-ui:1',
  partnerOrigin: 'https://partner.example.test',
  issuedAt: '2026-07-17T08:00:00.000Z',
  expiresAt: '2026-07-17T08:15:00.000Z',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <AccessInvitationPage lookupId={lookupId} />
    </QueryClientProvider>
  );
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AccessInvitationPage', () => {
  it('renders only verified public invitation context without a transaction action', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ lookupId, invitation }))
    );
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    const context = await screen.findByRole('region', {
      name: 'Invitation context'
    });
    expect(
      screen.getByRole('heading', { name: 'Access invitation' })
    ).toBeVisible();
    expect(within(context).getByText(invitation.offeringId)).toBeVisible();
    expect(within(context).getByText(invitation.partnerId)).toBeVisible();
    expect(within(context).getByText(invitation.partnerOrigin)).toBeVisible();
    expect(within(context).getByText('Local synthetic')).toBeVisible();
    expect(within(context).getByText('Disabled')).toBeVisible();
    expect(within(context).getByText('17 Jul 2026, 08:15 UTC')).toHaveAttribute(
      'datetime',
      invitation.expiresAt
    );
    expect(
      screen.getByText(
        /partner handles identity, eligibility, allocation, agreements, and acceptance/i
      )
    ).toBeVisible();
    expect(
      screen.getByText(/partner continuation is not configured/i)
    ).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/access/invitations/${lookupId}`,
      { headers: { accept: 'application/json' } }
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', {
        name: /buy|subscribe|continue to|approved|settlement/i
      })
    ).not.toBeInTheDocument();
    expect(context).not.toHaveTextContent(invitation.handoffId);
    expect(context).not.toHaveTextContent(invitation.tenantId);
    expect(context).not.toHaveTextContent(invitation.invitationId);
    expect(context).not.toHaveTextContent(invitation.issuedAt);
  });

  it.each([
    () =>
      Promise.resolve(jsonResponse({ error: 'private-access-sentinel' }, 400)),
    () =>
      Promise.resolve(jsonResponse({ error: 'private-access-sentinel' }, 404)),
    () => Promise.resolve(jsonResponse({ lookupId, invitation: {} })),
    () => Promise.reject(new Error('private-access-sentinel'))
  ])(
    'renders one unavailable state for an unavailable invitation',
    async (request) => {
      vi.stubGlobal('fetch', vi.fn<typeof fetch>(request));

      renderPage();

      const unavailable = await screen.findByText(
        'Invitation context is unavailable.'
      );
      const status = unavailable.closest('[role="status"]');
      expect(status).not.toBeNull();
      expect(status!).toHaveTextContent('Invitation context is unavailable.');
      expect(status!).not.toHaveTextContent('private-access-sentinel');
    }
  );
});
