import { useQuery } from '@tanstack/react-query';
import { getPartnerInvitation } from './api.js';
import { formatEvidenceTime } from './evidence-time.js';

export function AccessInvitationPage({
  lookupId
}: Readonly<{ lookupId: string }>) {
  const invitation = useQuery({
    queryKey: ['partner-invitation', lookupId],
    queryFn: () => getPartnerInvitation(lookupId),
    retry: false
  });

  return (
    <section
      aria-labelledby="access-invitation-heading"
      className="mx-auto max-w-3xl"
    >
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
        Access
      </p>
      <h1
        className="text-4xl font-semibold text-white sm:text-5xl"
        id="access-invitation-heading"
      >
        Access invitation
      </h1>
      {invitation.isPending ? (
        <p
          aria-label="Invitation context"
          className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5 text-zinc-300"
          role="status"
        >
          Loading invitation context...
        </p>
      ) : null}
      {invitation.isError ? (
        <p
          aria-label="Invitation context"
          className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5 text-zinc-300"
          role="status"
        >
          Invitation context is unavailable.
        </p>
      ) : null}
      {invitation.data ? (
        <InvitationContext invitation={invitation.data} />
      ) : null}
    </section>
  );
}

function InvitationContext({
  invitation
}: {
  invitation: Awaited<ReturnType<typeof getPartnerInvitation>>;
}) {
  return (
    <section
      aria-labelledby="invitation-context-heading"
      className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5"
    >
      <h2 className="m-0 text-xl text-white" id="invitation-context-heading">
        Invitation context
      </h2>
      <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
        <ContextItem label="Offering">{invitation.offeringId}</ContextItem>
        <ContextItem label="Partner">{invitation.partnerId}</ContextItem>
        <ContextItem label="Partner origin">
          {invitation.partnerOrigin}
        </ContextItem>
        <ContextItem label="Expires">
          <time dateTime={invitation.expiresAt}>
            {formatEvidenceTime(invitation.expiresAt)}
          </time>
        </ContextItem>
        <ContextItem label="Mode">Local synthetic</ContextItem>
        <ContextItem label="Production access">Disabled</ContextItem>
      </dl>
      <p className="mb-0 mt-6 text-sm leading-6 text-zinc-400">
        The partner handles identity, eligibility, allocation, agreements, and
        acceptance. PROJECT DINO does not make those decisions.
      </p>
      <p className="mb-0 mt-3 text-sm leading-6 text-zinc-400">
        Partner continuation is not configured.
      </p>
    </section>
  );
}

function ContextItem({
  children,
  label
}: Readonly<{ children: React.ReactNode; label: string }>) {
  return (
    <div>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="ml-0 mt-1 break-all text-white">{children}</dd>
    </div>
  );
}
