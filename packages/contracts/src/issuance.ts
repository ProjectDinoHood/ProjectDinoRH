import { z } from 'zod';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  schemaVersionSchema
} from './manifests.js';

const templateIdentityShape = {
  templateId: publicIdentifierSchema,
  templateVersion: schemaVersionSchema,
  contentHash: canonicalSha256Schema
} as const;

export const templateReferenceSchema = z.object(templateIdentityShape).strict();

export const approvedTemplateSchema = z
  .object({
    ...templateIdentityShape,
    approvalReferenceIds: z.array(publicIdentifierSchema).min(1).max(50),
    approvedAt: isoDateTimeSchema,
    use: z.literal('local_synthetic_simulation')
  })
  .strict();

export const templateApprovalCommandSchema = z
  .object({
    kind: z.literal('approve_template'),
    template: approvedTemplateSchema
  })
  .strict();

export const issuerWorkspaceSchema = z
  .object({
    workspaceId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    template: templateReferenceSchema,
    state: z.literal('draft')
  })
  .strict();

export const openWorkspaceCommandSchema = z
  .object({
    kind: z.literal('open_workspace'),
    workspaceId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    template: templateReferenceSchema
  })
  .strict();

export const unsignedDeploymentBundleSchema = z
  .object({
    bundleId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    workspaceId: publicIdentifierSchema,
    template: templateReferenceSchema,
    parametersHash: canonicalSha256Schema,
    artifactHash: canonicalSha256Schema,
    targetEnvironment: z.literal('local_synthetic'),
    signed: z.literal(false),
    deploymentEnabled: z.literal(false)
  })
  .strict();

export const buildUnsignedBundleCommandSchema = z
  .object({
    kind: z.literal('build_unsigned_bundle'),
    bundleId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    workspaceId: publicIdentifierSchema,
    parametersHash: canonicalSha256Schema,
    artifactHash: canonicalSha256Schema
  })
  .strict();

export const simulationFailureFamilySchema = z.enum([
  'workspace_not_found',
  'bundle_not_found',
  'tenant_access_denied',
  'workspace_bundle_mismatch',
  'template_not_approved',
  'template_identity_mismatch'
]);

export const deterministicSimulationResultSchema = z
  .object({
    simulationId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    workspaceId: publicIdentifierSchema,
    bundleId: publicIdentifierSchema,
    status: z.enum(['passed', 'failed']),
    failureFamilies: z.array(simulationFailureFamilySchema).max(6),
    deterministic: z.literal(true),
    deploymentEnabled: z.literal(false)
  })
  .strict()
  .superRefine((result, context) => {
    const failureIndexes = result.failureFamilies.map((family) =>
      simulationFailureFamilySchema.options.indexOf(family)
    );
    const canonicallyOrdered = failureIndexes.every((failureIndex, index) => {
      const previousIndex = failureIndexes[index - 1];
      return previousIndex === undefined || previousIndex < failureIndex;
    });
    if (!canonicallyOrdered) {
      context.addIssue({
        code: 'custom',
        path: ['failureFamilies'],
        message: 'Failure families must be unique and in canonical order.'
      });
    }

    const expectedStatus =
      result.failureFamilies.length === 0 ? 'passed' : 'failed';
    if (result.status !== expectedStatus) {
      context.addIssue({
        code: 'custom',
        path: ['status'],
        message: 'Status must match the presence of failure families.'
      });
    }
  });

export const simulateBundleCommandSchema = z
  .object({
    kind: z.literal('simulate_bundle'),
    simulationId: publicIdentifierSchema,
    tenantId: publicIdentifierSchema,
    workspaceId: publicIdentifierSchema,
    bundleId: publicIdentifierSchema
  })
  .strict();

export const gateBIssuanceCommandSchema = z.discriminatedUnion('kind', [
  templateApprovalCommandSchema,
  openWorkspaceCommandSchema,
  buildUnsignedBundleCommandSchema,
  simulateBundleCommandSchema
]);

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type TemplateReference = DeepReadonly<
  z.infer<typeof templateReferenceSchema>
>;
export type ApprovedTemplate = DeepReadonly<
  z.infer<typeof approvedTemplateSchema>
>;
export type IssuerWorkspace = DeepReadonly<
  z.infer<typeof issuerWorkspaceSchema>
>;
export type UnsignedDeploymentBundle = DeepReadonly<
  z.infer<typeof unsignedDeploymentBundleSchema>
>;
export type SimulationFailureFamily = z.infer<
  typeof simulationFailureFamilySchema
>;
export type DeterministicSimulationResult = DeepReadonly<
  z.infer<typeof deterministicSimulationResultSchema>
>;
export type GateBIssuanceArtifact =
  | ApprovedTemplate
  | IssuerWorkspace
  | UnsignedDeploymentBundle
  | DeterministicSimulationResult;

export type GateBIssuanceErrorFamily =
  | 'invalid_input'
  | 'template_version_conflict'
  | 'template_version_rollback'
  | 'template_not_approved'
  | 'template_identity_mismatch'
  | 'workspace_not_found'
  | 'workspace_identity_conflict'
  | 'tenant_access_denied'
  | 'bundle_identity_conflict'
  | 'simulation_identity_conflict';

export type GateBIssuanceState = Readonly<{
  templates: Readonly<Record<string, ApprovedTemplate>>;
  templateHighWater: Readonly<Record<string, string>>;
  workspaces: Readonly<Record<string, IssuerWorkspace>>;
  bundles: Readonly<Record<string, UnsignedDeploymentBundle>>;
  simulations: Readonly<Record<string, DeterministicSimulationResult>>;
}>;

export const gateBIssuanceStateSchema = z
  .object({
    templates: z.record(z.string(), approvedTemplateSchema),
    templateHighWater: z.record(z.string(), schemaVersionSchema),
    workspaces: z.record(z.string(), issuerWorkspaceSchema),
    bundles: z.record(z.string(), unsignedDeploymentBundleSchema),
    simulations: z.record(z.string(), deterministicSimulationResultSchema)
  })
  .strict()
  .superRefine((state, context) => {
    const expectedHighWater = new Map<string, string>();

    for (const [key, template] of Object.entries(state.templates)) {
      if (key !== templateKey(template)) {
        context.addIssue({
          code: 'custom',
          path: ['templates', key],
          message: 'Template key must match its canonical identity.'
        });
      }

      const retainedVersion = expectedHighWater.get(template.templateId);
      if (
        retainedVersion === undefined ||
        compareSemanticVersions(template.templateVersion, retainedVersion) > 0
      ) {
        expectedHighWater.set(template.templateId, template.templateVersion);
      }
    }

    if (
      Object.keys(state.templateHighWater).length !== expectedHighWater.size
    ) {
      context.addIssue({
        code: 'custom',
        path: ['templateHighWater'],
        message: 'Template high-water entries must match retained templates.'
      });
    }
    for (const [templateId, version] of Object.entries(
      state.templateHighWater
    )) {
      if (expectedHighWater.get(templateId) !== version) {
        context.addIssue({
          code: 'custom',
          path: ['templateHighWater', templateId],
          message: 'Template high-water version must be the greatest retained.'
        });
      }
    }

    for (const [key, workspace] of Object.entries(state.workspaces)) {
      if (key !== workspace.workspaceId) {
        context.addIssue({
          code: 'custom',
          path: ['workspaces', key],
          message: 'Workspace key must match its identity.'
        });
      }

      const template = ownEntry(
        state.templates,
        templateKey(workspace.template)
      );
      if (
        template === undefined ||
        !templateReferencesEqual(template, workspace.template)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['workspaces', key, 'template'],
          message: 'Workspace template must match a retained template.'
        });
      }
    }

    for (const [key, bundle] of Object.entries(state.bundles)) {
      if (key !== bundle.bundleId) {
        context.addIssue({
          code: 'custom',
          path: ['bundles', key],
          message: 'Bundle key must match its identity.'
        });
      }

      const workspace = ownEntry(state.workspaces, bundle.workspaceId);
      if (
        workspace === undefined ||
        workspace.tenantId !== bundle.tenantId ||
        !templateReferencesEqual(workspace.template, bundle.template)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['bundles', key],
          message: 'Bundle must match its retained workspace.'
        });
      }
    }

    for (const [key, simulation] of Object.entries(state.simulations)) {
      if (key !== simulation.simulationId) {
        context.addIssue({
          code: 'custom',
          path: ['simulations', key],
          message: 'Simulation key must match its identity.'
        });
      }

      const expected = evaluateSimulation(state, {
        kind: 'simulate_bundle',
        simulationId: simulation.simulationId,
        tenantId: simulation.tenantId,
        workspaceId: simulation.workspaceId,
        bundleId: simulation.bundleId
      });
      if (!deterministicSimulationResultsEqual(simulation, expected)) {
        context.addIssue({
          code: 'custom',
          path: ['simulations', key],
          message: 'Simulation result must match its deterministic inputs.'
        });
      }
    }
  })
  .transform((state): GateBIssuanceState => immutableCopy(state));

export type GateBIssuanceTransition =
  | Readonly<{
      ok: true;
      state: GateBIssuanceState;
      artifact: GateBIssuanceArtifact;
    }>
  | Readonly<{
      ok: false;
      state: GateBIssuanceState;
      error: Readonly<{ family: GateBIssuanceErrorFamily }>;
    }>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isDeeplyFrozen(value: object): boolean {
  return (
    Object.isFrozen(value) &&
    Object.values(value).every(
      (entry) => !isObject(entry) || isDeeplyFrozen(entry)
    )
  );
}

function immutableCopy<T>(value: T): DeepReadonly<T> {
  if (!isObject(value)) return value as DeepReadonly<T>;
  if (isDeeplyFrozen(value)) return value as DeepReadonly<T>;

  if (isUnknownArray(value)) {
    return Object.freeze(
      value.map((entry) => immutableCopy(entry))
    ) as DeepReadonly<T>;
  }

  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, immutableCopy(entry)])
    )
  ) as DeepReadonly<T>;
}

export function createGateBIssuanceState(): GateBIssuanceState {
  return gateBIssuanceStateSchema.parse({
    templates: {},
    templateHighWater: {},
    workspaces: {},
    bundles: {},
    simulations: {}
  });
}

function ownEntry<T>(
  registry: Readonly<Record<string, T>>,
  key: string
): T | undefined {
  return Object.prototype.hasOwnProperty.call(registry, key)
    ? registry[key]
    : undefined;
}

function templateKey(reference: TemplateReference): string {
  return `${reference.templateId}@${reference.templateVersion}`;
}

function compareSemanticVersions(left: string, right: string): number {
  const leftParts = left.split('.').map(BigInt);
  const rightParts = right.split('.').map(BigInt);

  for (let index = 0; index < 3; index += 1) {
    const leftPart = leftParts[index];
    const rightPart = rightParts[index];
    if (leftPart === undefined || rightPart === undefined) {
      throw new Error('Expected validated semantic versions.');
    }
    if (leftPart < rightPart) return -1;
    if (leftPart > rightPart) return 1;
  }

  return 0;
}

function approvedTemplatesEqual(
  left: ApprovedTemplate,
  right: ApprovedTemplate
): boolean {
  return (
    left.templateId === right.templateId &&
    left.templateVersion === right.templateVersion &&
    left.contentHash === right.contentHash &&
    left.approvedAt === right.approvedAt &&
    left.use === right.use &&
    left.approvalReferenceIds.length === right.approvalReferenceIds.length &&
    left.approvalReferenceIds.every(
      (referenceId, index) => referenceId === right.approvalReferenceIds[index]
    )
  );
}

function templateReferencesEqual(
  left: TemplateReference,
  right: TemplateReference
): boolean {
  return (
    left.templateId === right.templateId &&
    left.templateVersion === right.templateVersion &&
    left.contentHash === right.contentHash
  );
}

function unsignedDeploymentBundlesEqual(
  left: UnsignedDeploymentBundle,
  right: UnsignedDeploymentBundle
): boolean {
  return (
    left.bundleId === right.bundleId &&
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    templateReferencesEqual(left.template, right.template) &&
    left.parametersHash === right.parametersHash &&
    left.artifactHash === right.artifactHash &&
    left.targetEnvironment === right.targetEnvironment &&
    left.signed === right.signed &&
    left.deploymentEnabled === right.deploymentEnabled
  );
}

function simulationInputsEqual(
  result: DeterministicSimulationResult,
  command: z.infer<typeof simulateBundleCommandSchema>
): boolean {
  return (
    result.simulationId === command.simulationId &&
    result.tenantId === command.tenantId &&
    result.workspaceId === command.workspaceId &&
    result.bundleId === command.bundleId
  );
}

function deterministicSimulationResultsEqual(
  left: DeterministicSimulationResult,
  right: DeterministicSimulationResult
): boolean {
  return (
    left.simulationId === right.simulationId &&
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    left.bundleId === right.bundleId &&
    left.status === right.status &&
    left.deterministic === right.deterministic &&
    left.deploymentEnabled === right.deploymentEnabled &&
    left.failureFamilies.length === right.failureFamilies.length &&
    left.failureFamilies.every(
      (family, index) => family === right.failureFamilies[index]
    )
  );
}

function evaluateSimulation(
  state: GateBIssuanceState,
  command: z.infer<typeof simulateBundleCommandSchema>
): DeterministicSimulationResult {
  const failureFamilies = new Set<SimulationFailureFamily>();
  const workspace = ownEntry(state.workspaces, command.workspaceId);
  const bundle = ownEntry(state.bundles, command.bundleId);

  if (workspace === undefined) {
    failureFamilies.add('workspace_not_found');
  }
  if (bundle === undefined) {
    failureFamilies.add('bundle_not_found');
  }
  if (
    (workspace !== undefined && workspace.tenantId !== command.tenantId) ||
    (bundle !== undefined && bundle.tenantId !== command.tenantId)
  ) {
    failureFamilies.add('tenant_access_denied');
  }
  if (
    workspace !== undefined &&
    bundle !== undefined &&
    (bundle.workspaceId !== workspace.workspaceId ||
      bundle.tenantId !== workspace.tenantId)
  ) {
    failureFamilies.add('workspace_bundle_mismatch');
  }

  const templateReferences = [workspace?.template, bundle?.template].filter(
    (reference): reference is TemplateReference => reference !== undefined
  );
  const retainedTemplates = templateReferences.map((reference) => ({
    reference,
    approved: ownEntry(state.templates, templateKey(reference))
  }));
  if (retainedTemplates.some(({ approved }) => approved === undefined)) {
    failureFamilies.add('template_not_approved');
  }
  if (
    (workspace !== undefined &&
      bundle !== undefined &&
      !templateReferencesEqual(workspace.template, bundle.template)) ||
    retainedTemplates.some(
      ({ reference, approved }) =>
        approved !== undefined && approved.contentHash !== reference.contentHash
    )
  ) {
    failureFamilies.add('template_identity_mismatch');
  }

  const orderedFailures = [...failureFamilies];
  return {
    simulationId: command.simulationId,
    tenantId: command.tenantId,
    workspaceId: command.workspaceId,
    bundleId: command.bundleId,
    status: orderedFailures.length === 0 ? 'passed' : 'failed',
    failureFamilies: orderedFailures,
    deterministic: true,
    deploymentEnabled: false
  };
}

export function transitionGateBIssuance(
  state: GateBIssuanceState,
  command: unknown
): GateBIssuanceTransition {
  const parsedCommand = gateBIssuanceCommandSchema.safeParse(command);
  if (!parsedCommand.success) {
    return {
      ok: false,
      state,
      error: { family: 'invalid_input' }
    };
  }

  if (parsedCommand.data.kind === 'simulate_bundle') {
    const commandData = parsedCommand.data;
    const existing = ownEntry(state.simulations, commandData.simulationId);
    if (existing !== undefined) {
      if (simulationInputsEqual(existing, commandData)) {
        return { ok: true, state, artifact: existing };
      }
      return {
        ok: false,
        state,
        error: { family: 'simulation_identity_conflict' }
      };
    }

    const result = immutableCopy(evaluateSimulation(state, commandData));
    return {
      ok: true,
      state: immutableCopy({
        ...state,
        simulations: { ...state.simulations, [result.simulationId]: result }
      }),
      artifact: result
    };
  }

  if (parsedCommand.data.kind === 'build_unsigned_bundle') {
    const commandData = parsedCommand.data;
    const workspace = ownEntry(state.workspaces, commandData.workspaceId);
    if (workspace === undefined) {
      return {
        ok: false,
        state,
        error: { family: 'workspace_not_found' }
      };
    }
    if (workspace.tenantId !== commandData.tenantId) {
      return {
        ok: false,
        state,
        error: { family: 'tenant_access_denied' }
      };
    }

    const bundle = immutableCopy({
      bundleId: commandData.bundleId,
      tenantId: commandData.tenantId,
      workspaceId: commandData.workspaceId,
      template: immutableCopy(workspace.template),
      parametersHash: commandData.parametersHash,
      artifactHash: commandData.artifactHash,
      targetEnvironment: 'local_synthetic',
      signed: false,
      deploymentEnabled: false
    } as const);
    const existing = ownEntry(state.bundles, bundle.bundleId);
    if (existing !== undefined) {
      if (unsignedDeploymentBundlesEqual(existing, bundle)) {
        return { ok: true, state, artifact: existing };
      }
      return {
        ok: false,
        state,
        error: { family: 'bundle_identity_conflict' }
      };
    }

    return {
      ok: true,
      state: immutableCopy({
        ...state,
        bundles: { ...state.bundles, [bundle.bundleId]: bundle }
      }),
      artifact: bundle
    };
  }

  if (parsedCommand.data.kind === 'open_workspace') {
    const commandData = parsedCommand.data;
    const existing = ownEntry(state.workspaces, commandData.workspaceId);
    if (existing !== undefined) {
      if (
        existing.tenantId === commandData.tenantId &&
        templateReferencesEqual(existing.template, commandData.template)
      ) {
        return { ok: true, state, artifact: existing };
      }
      return {
        ok: false,
        state,
        error: { family: 'workspace_identity_conflict' }
      };
    }

    const approvedTemplate = ownEntry(
      state.templates,
      templateKey(commandData.template)
    );
    if (approvedTemplate === undefined) {
      return {
        ok: false,
        state,
        error: { family: 'template_not_approved' }
      };
    }
    if (approvedTemplate.contentHash !== commandData.template.contentHash) {
      return {
        ok: false,
        state,
        error: { family: 'template_identity_mismatch' }
      };
    }

    const workspace = immutableCopy({
      workspaceId: commandData.workspaceId,
      tenantId: commandData.tenantId,
      template: commandData.template,
      state: 'draft'
    } as const);
    return {
      ok: true,
      state: immutableCopy({
        ...state,
        workspaces: { ...state.workspaces, [workspace.workspaceId]: workspace }
      }),
      artifact: workspace
    };
  }

  const template = immutableCopy(parsedCommand.data.template);
  const key = templateKey(template);
  const existing = ownEntry(state.templates, key);
  if (existing !== undefined) {
    if (approvedTemplatesEqual(existing, template)) {
      return { ok: true, state, artifact: existing };
    }
    return {
      ok: false,
      state,
      error: { family: 'template_version_conflict' }
    };
  }

  const highWater = ownEntry(state.templateHighWater, template.templateId);
  if (
    highWater !== undefined &&
    compareSemanticVersions(template.templateVersion, highWater) < 0
  ) {
    return {
      ok: false,
      state,
      error: { family: 'template_version_rollback' }
    };
  }

  return {
    ok: true,
    state: immutableCopy({
      templates: { ...state.templates, [key]: template },
      templateHighWater: {
        ...state.templateHighWater,
        [template.templateId]: template.templateVersion
      },
      workspaces: state.workspaces,
      bundles: state.bundles,
      simulations: state.simulations
    }),
    artifact: template
  };
}
