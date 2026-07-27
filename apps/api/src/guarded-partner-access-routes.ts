import type { PartnerHandoffRepositoryPort } from '@project-dino/database';
import type { FastifyInstance, RouteOptions } from 'fastify';
import type { PartnerRedirectGrantClaimPort } from './local-synthetic-partner-redirect-grant-registry.js';
import { registerPartnerCallbackRoute } from './partner-callback-route.js';
import type { TrustedPartnerCallbackKeyLookupPort } from './partner-callback-coordinator.js';
import { registerPartnerInvitationReadRoute } from './partner-invitation-read-route.js';
import type {
  PartnerInvitationLookupPort,
  PreparedPartnerHandoffLookupPort,
  TrustedPartnerDirectoryPort
} from './partner-invitation-resolver.js';
import { registerPartnerRedirectRoute } from './partner-redirect-route.js';

export function registerGuardedPartnerAccessRoutes(
  app: FastifyInstance,
  options: Readonly<{
    applicationOrigin: string;
    clock: () => Date;
    guard: NonNullable<RouteOptions['onRequest']>;
    invitationLookup: PartnerInvitationLookupPort;
    handoffLookup: PreparedPartnerHandoffLookupPort;
    partnerDirectory: TrustedPartnerDirectoryPort;
    grantClaims: PartnerRedirectGrantClaimPort;
    repository: PartnerHandoffRepositoryPort;
    keyDirectory: TrustedPartnerCallbackKeyLookupPort;
  }>
): void {
  if (!options.guard) {
    throw new Error('Partner access guard is required.');
  }
  registerPartnerInvitationReadRoute(app, {
    clock: options.clock,
    invitationLookup: options.invitationLookup,
    handoffLookup: options.handoffLookup,
    partnerDirectory: options.partnerDirectory,
    guard: options.guard
  });
  registerPartnerCallbackRoute(app, {
    clock: options.clock,
    repository: options.repository,
    keyDirectory: options.keyDirectory,
    guard: options.guard
  });
  registerPartnerRedirectRoute(app, {
    applicationOrigin: options.applicationOrigin,
    clock: options.clock,
    invitationLookup: options.invitationLookup,
    handoffLookup: options.handoffLookup,
    partnerDirectory: options.partnerDirectory,
    grantClaims: options.grantClaims,
    repository: options.repository,
    guard: options.guard
  });
}
