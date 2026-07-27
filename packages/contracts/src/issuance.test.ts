import { describe, expect, it } from 'vitest';
import {
  approvedTemplateSchema,
  buildUnsignedBundleCommandSchema,
  createGateBIssuanceState,
  deterministicSimulationResultSchema,
  gateBIssuanceStateSchema,
  issuerWorkspaceSchema,
  simulateBundleCommandSchema,
  simulationFailureFamilySchema,
  transitionGateBIssuance,
  unsignedDeploymentBundleSchema
} from './issuance.js';
import type {
  ApprovedTemplate,
  DeterministicSimulationResult,
  GateBIssuanceState,
  IssuerWorkspace,
  UnsignedDeploymentBundle
} from './issuance.js';

const approvedTemplate = {
  templateId: 'template:synthetic-asset',
  templateVersion: '1.2.0',
  contentHash: 'a'.repeat(64),
  approvalReferenceIds: ['approval:gate-b-template'],
  approvedAt: '2026-07-15T00:00:00.000Z',
  use: 'local_synthetic_simulation'
} as const;

const workspace = {
  workspaceId: 'workspace:synthetic-issuer',
  tenantId: 'tenant:synthetic-issuer',
  template: {
    templateId: approvedTemplate.templateId,
    templateVersion: approvedTemplate.templateVersion,
    contentHash: approvedTemplate.contentHash
  },
  state: 'draft'
} as const;

const buildBundleCommand = {
  kind: 'build_unsigned_bundle',
  bundleId: 'bundle:synthetic-issuer:1',
  tenantId: workspace.tenantId,
  workspaceId: workspace.workspaceId,
  parametersHash: 'b'.repeat(64),
  artifactHash: 'c'.repeat(64)
} as const;

const unsignedBundle = {
  bundleId: buildBundleCommand.bundleId,
  tenantId: buildBundleCommand.tenantId,
  workspaceId: buildBundleCommand.workspaceId,
  template: workspace.template,
  parametersHash: buildBundleCommand.parametersHash,
  artifactHash: buildBundleCommand.artifactHash,
  targetEnvironment: 'local_synthetic',
  signed: false,
  deploymentEnabled: false
} as const;

const simulateBundleCommand = {
  kind: 'simulate_bundle',
  simulationId: 'simulation:synthetic-issuer:1',
  tenantId: workspace.tenantId,
  workspaceId: workspace.workspaceId,
  bundleId: buildBundleCommand.bundleId
} as const;

function createOpenedWorkspaceState() {
  const approved = transitionGateBIssuance(createGateBIssuanceState(), {
    kind: 'approve_template',
    template: approvedTemplate
  });
  if (!approved.ok) throw new Error('Expected approval success.');

  const opened = transitionGateBIssuance(approved.state, {
    kind: 'open_workspace',
    workspaceId: workspace.workspaceId,
    tenantId: workspace.tenantId,
    template: workspace.template
  });
  if (!opened.ok) throw new Error('Expected workspace success.');

  return opened.state;
}

function createCompleteGateBState() {
  const built = transitionGateBIssuance(
    createOpenedWorkspaceState(),
    buildBundleCommand
  );
  if (!built.ok) throw new Error('Expected bundle success.');

  return built.state;
}

function createSimulatedGateBState() {
  const simulated = transitionGateBIssuance(
    createCompleteGateBState(),
    simulateBundleCommand
  );
  if (!simulated.ok) throw new Error('Expected simulation success.');

  return simulated.state;
}

function expectDeeplyFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;

  expect(Object.isFrozen(value)).toBe(true);
  for (const entry of Object.values(value)) expectDeeplyFrozen(entry);
}

describe('Gate B issuance aggregate schema', () => {
  it('parses and freezes a transition-generated JSON round-trip', () => {
    const state = createSimulatedGateBState();
    const parsed = gateBIssuanceStateSchema.parse(
      JSON.parse(JSON.stringify(state))
    );

    expect(parsed).toEqual(state);
    expectDeeplyFrozen(parsed);
  });

  it.each([
    [
      'template key mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        templates: {
          'template:moved@1.2.0':
            state.templates[
              `${approvedTemplate.templateId}@${approvedTemplate.templateVersion}`
            ]
        }
      })
    ],
    [
      'wrong high-water version',
      (state: GateBIssuanceState) => ({
        ...state,
        templateHighWater: { [approvedTemplate.templateId]: '0.9.0' }
      })
    ],
    [
      'workspace key mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        workspaces: {
          'workspace:moved': state.workspaces[workspace.workspaceId]
        }
      })
    ],
    [
      'workspace template mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        workspaces: {
          [workspace.workspaceId]: {
            ...state.workspaces[workspace.workspaceId],
            template: { ...workspace.template, contentHash: 'd'.repeat(64) }
          }
        }
      })
    ],
    [
      'bundle tenant mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        bundles: {
          [unsignedBundle.bundleId]: {
            ...state.bundles[unsignedBundle.bundleId],
            tenantId: 'tenant:other-issuer'
          }
        }
      })
    ],
    [
      'bundle template mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        bundles: {
          [unsignedBundle.bundleId]: {
            ...state.bundles[unsignedBundle.bundleId],
            template: {
              ...unsignedBundle.template,
              contentHash: 'd'.repeat(64)
            }
          }
        }
      })
    ],
    [
      'simulation key mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        simulations: {
          'simulation:moved':
            state.simulations[simulateBundleCommand.simulationId]
        }
      })
    ],
    [
      'simulation result mismatch',
      (state: GateBIssuanceState) => ({
        ...state,
        simulations: {
          [simulateBundleCommand.simulationId]: {
            ...state.simulations[simulateBundleCommand.simulationId],
            status: 'failed',
            failureFamilies: ['bundle_not_found']
          }
        }
      })
    ],
    [
      'unknown field',
      (state: GateBIssuanceState) => ({
        ...state,
        privateKey: 'prohibited'
      })
    ]
  ] as const)('rejects %s', (_name, mutate) => {
    const state = createSimulatedGateBState();

    expect(
      gateBIssuanceStateSchema.safeParse(
        JSON.parse(JSON.stringify(mutate(state)))
      ).success
    ).toBe(false);
  });
});

describe('Gate B state immutability', () => {
  it('exposes recursively readonly artifact and state types', () => {
    const assertReadonly = (
      state: GateBIssuanceState,
      template: ApprovedTemplate,
      storedWorkspace: IssuerWorkspace,
      bundle: UnsignedDeploymentBundle,
      simulation: DeterministicSimulationResult
    ) => {
      // @ts-expect-error State maps are readonly.
      state.templates.injected = template;
      // @ts-expect-error Approved-template fields are readonly.
      template.approvedAt = '2026-07-16T00:00:00.000Z';
      // @ts-expect-error Approved-template arrays are readonly.
      template.approvalReferenceIds[0] = 'approval:injected';
      // @ts-expect-error Workspace fields are readonly.
      storedWorkspace.tenantId = 'tenant:injected';
      // @ts-expect-error Nested workspace template fields are readonly.
      storedWorkspace.template.contentHash = 'd'.repeat(64);
      // @ts-expect-error Bundle fields are readonly.
      bundle.parametersHash = 'd'.repeat(64);
      // @ts-expect-error Nested bundle template fields are readonly.
      bundle.template.contentHash = 'd'.repeat(64);
      // @ts-expect-error Simulation fields are readonly.
      simulation.status = 'failed';
      // @ts-expect-error Simulation arrays are readonly.
      simulation.failureFamilies[0] = 'bundle_not_found';
    };

    expect(assertReadonly).toBeTypeOf('function');
  });

  it('makes top-level state maps immutable at runtime', () => {
    const simulated = transitionGateBIssuance(
      createCompleteGateBState(),
      simulateBundleCommand
    );
    if (!simulated.ok || !('failureFamilies' in simulated.artifact)) {
      throw new Error('Expected simulation success.');
    }
    const state = simulated.state;

    expect(Reflect.set(state.templates, 'injected', approvedTemplate)).toBe(
      false
    );
    expect(Reflect.set(state.templateHighWater, 'injected', '1.2.0')).toBe(
      false
    );
    expect(Reflect.set(state.workspaces, 'injected', workspace)).toBe(false);
    expect(Reflect.set(state.bundles, 'injected', unsignedBundle)).toBe(false);
    expect(Reflect.set(state.simulations, 'injected', simulated.artifact)).toBe(
      false
    );
  });

  it('makes accepted artifacts and nested values immutable at runtime', () => {
    const complete = createCompleteGateBState();
    const template =
      complete.templates[
        `${approvedTemplate.templateId}@${approvedTemplate.templateVersion}`
      ];
    const storedWorkspace = complete.workspaces[workspace.workspaceId];
    const bundle = complete.bundles[unsignedBundle.bundleId];
    if (
      template === undefined ||
      storedWorkspace === undefined ||
      bundle === undefined
    ) {
      throw new Error('Expected complete stored artifacts.');
    }
    const simulated = transitionGateBIssuance(createGateBIssuanceState(), {
      ...simulateBundleCommand,
      simulationId: 'simulation:immutability'
    });
    if (!simulated.ok || !('failureFamilies' in simulated.artifact)) {
      throw new Error('Expected simulation success.');
    }
    const simulation = simulated.artifact;

    expect(
      Reflect.set(template, 'approvedAt', '2026-07-16T00:00:00.000Z')
    ).toBe(false);
    expect(
      Reflect.set(template.approvalReferenceIds, 0, 'approval:injected')
    ).toBe(false);
    expect(Reflect.set(storedWorkspace, 'tenantId', 'tenant:injected')).toBe(
      false
    );
    expect(
      Reflect.set(storedWorkspace.template, 'contentHash', 'd'.repeat(64))
    ).toBe(false);
    expect(Reflect.set(bundle, 'parametersHash', 'd'.repeat(64))).toBe(false);
    expect(Reflect.set(bundle, 'artifactHash', 'd'.repeat(64))).toBe(false);
    expect(Reflect.set(bundle.template, 'contentHash', 'd'.repeat(64))).toBe(
      false
    );
    expect(Reflect.set(simulation, 'status', 'passed')).toBe(false);
    expect(
      Reflect.set(simulation.failureFamilies, 0, 'tenant_access_denied')
    ).toBe(false);
  });

  it('does not freeze caller-owned command inputs', () => {
    const callerTemplate = {
      ...approvedTemplate,
      approvalReferenceIds: [...approvedTemplate.approvalReferenceIds]
    };
    const approved = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: callerTemplate
    });
    expect(approved.ok).toBe(true);
    expect(Object.isFrozen(callerTemplate)).toBe(false);
    expect(Object.isFrozen(callerTemplate.approvalReferenceIds)).toBe(false);
  });
});

describe('Gate B approved-template registry', () => {
  it('treats inherited template high-water keys as ordinary identifiers', () => {
    const template = {
      ...approvedTemplate,
      templateId: 'constructor'
    } as const;

    const created = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('Expected approval success.');

    const replay = transitionGateBIssuance(created.state, {
      kind: 'approve_template',
      template
    });
    expect(replay).toEqual({
      ok: true,
      state: created.state,
      artifact: created.artifact
    });
    if (!replay.ok) throw new Error('Expected approval replay success.');
    expect(replay.artifact).toBe(created.artifact);

    const conflict = transitionGateBIssuance(created.state, {
      kind: 'approve_template',
      template: { ...template, contentHash: 'b'.repeat(64) }
    });
    expect(conflict).toEqual({
      ok: false,
      state: created.state,
      error: { family: 'template_version_conflict' }
    });
  });

  it('accepts strict local-synthetic template metadata', () => {
    expect(approvedTemplateSchema.parse(approvedTemplate)).toEqual(
      approvedTemplate
    );
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        signature: 'prohibited'
      })
    ).toThrow();
  });

  it('rejects malformed identifiers', () => {
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        templateId: 'template/synthetic-asset'
      })
    ).toThrow();
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        approvalReferenceIds: ['approval/gate-b-template']
      })
    ).toThrow();
  });

  it('rejects uppercase hashes', () => {
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        contentHash: 'A'.repeat(64)
      })
    ).toThrow();
  });

  it('rejects invalid timestamps', () => {
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        approvedAt: 'not-a-timestamp'
      })
    ).toThrow();
  });

  it('rejects unapproved uses', () => {
    expect(() =>
      approvedTemplateSchema.parse({
        ...approvedTemplate,
        use: 'mainnet_issuance'
      })
    ).toThrow();
  });

  it('rejects unknown command fields without changing state', () => {
    const initial = createGateBIssuanceState();
    const result = transitionGateBIssuance(initial, {
      kind: 'approve_template',
      template: approvedTemplate,
      signature: 'prohibited'
    });

    expect(result).toEqual({
      ok: false,
      state: initial,
      error: { family: 'invalid_input' }
    });
    expect(result.state).toBe(initial);
  });

  it('accepts exact replay without changing state', () => {
    const initial = createGateBIssuanceState();
    const first = transitionGateBIssuance(initial, {
      kind: 'approve_template',
      template: approvedTemplate
    });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('Expected approval success.');

    const replay = transitionGateBIssuance(first.state, {
      kind: 'approve_template',
      template: approvedTemplate
    });
    expect(replay).toEqual({
      ok: true,
      state: first.state,
      artifact: approvedTemplate
    });
    expect(replay.state).toBe(first.state);
  });

  it('rejects conflicting and rollback versions without changing state', () => {
    const initial = createGateBIssuanceState();
    const approved = transitionGateBIssuance(initial, {
      kind: 'approve_template',
      template: approvedTemplate
    });
    if (!approved.ok) throw new Error('Expected approval success.');

    const conflict = transitionGateBIssuance(approved.state, {
      kind: 'approve_template',
      template: { ...approvedTemplate, contentHash: 'b'.repeat(64) }
    });
    expect(conflict).toEqual({
      ok: false,
      state: approved.state,
      error: { family: 'template_version_conflict' }
    });
    expect(conflict.state).toBe(approved.state);

    const rollback = transitionGateBIssuance(approved.state, {
      kind: 'approve_template',
      template: { ...approvedTemplate, templateVersion: '1.1.9' }
    });
    expect(rollback).toEqual({
      ok: false,
      state: approved.state,
      error: { family: 'template_version_rollback' }
    });
    expect(rollback.state).toBe(approved.state);
  });

  it('advances versions using numeric semantic-version ordering', () => {
    const initial = createGateBIssuanceState();
    const versionOneNine = {
      ...approvedTemplate,
      templateVersion: '1.9.0'
    } as const;
    const versionOneTen = {
      ...approvedTemplate,
      templateVersion: '1.10.0',
      contentHash: 'b'.repeat(64)
    } as const;
    const first = transitionGateBIssuance(initial, {
      kind: 'approve_template',
      template: versionOneNine
    });
    if (!first.ok) throw new Error('Expected first approval success.');

    const advanced = transitionGateBIssuance(first.state, {
      kind: 'approve_template',
      template: versionOneTen
    });

    expect(advanced).toEqual({
      ok: true,
      state: {
        templates: {
          'template:synthetic-asset@1.9.0': versionOneNine,
          'template:synthetic-asset@1.10.0': versionOneTen
        },
        templateHighWater: { 'template:synthetic-asset': '1.10.0' },
        workspaces: {},
        bundles: {},
        simulations: {}
      },
      artifact: versionOneTen
    });
    expect(initial).toEqual({
      templates: {},
      templateHighWater: {},
      workspaces: {},
      bundles: {},
      simulations: {}
    });
  });

  it('accepts exact replay of a retained version below the high-water mark', () => {
    const versionOneNine = {
      ...approvedTemplate,
      templateVersion: '1.9.0'
    } as const;
    const versionOneTen = {
      ...approvedTemplate,
      templateVersion: '1.10.0',
      contentHash: 'b'.repeat(64)
    } as const;
    const first = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: versionOneNine
    });
    if (!first.ok) throw new Error('Expected first approval success.');
    const second = transitionGateBIssuance(first.state, {
      kind: 'approve_template',
      template: versionOneTen
    });
    if (!second.ok) throw new Error('Expected second approval success.');

    const replay = transitionGateBIssuance(second.state, {
      kind: 'approve_template',
      template: versionOneNine
    });

    expect(replay).toEqual({
      ok: true,
      state: second.state,
      artifact: versionOneNine
    });
    expect(replay.state).toBe(second.state);
  });
});

describe('Gate B issuer workspaces', () => {
  it('treats inherited workspace keys as ordinary identifiers', () => {
    const approved = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: approvedTemplate
    });
    if (!approved.ok) throw new Error('Expected approval success.');
    const command = {
      kind: 'open_workspace',
      workspaceId: 'toString',
      tenantId: workspace.tenantId,
      template: workspace.template
    } as const;

    const created = transitionGateBIssuance(approved.state, command);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('Expected workspace success.');

    const replay = transitionGateBIssuance(created.state, command);
    expect(replay).toEqual({
      ok: true,
      state: created.state,
      artifact: created.artifact
    });
    if (!replay.ok) throw new Error('Expected workspace replay success.');
    expect(replay.artifact).toBe(created.artifact);

    const conflict = transitionGateBIssuance(created.state, {
      ...command,
      tenantId: 'tenant:other-issuer'
    });
    expect(conflict).toEqual({
      ok: false,
      state: created.state,
      error: { family: 'workspace_identity_conflict' }
    });
  });

  it('accepts strict workspace metadata without identity evidence', () => {
    expect(issuerWorkspaceSchema.parse(workspace)).toEqual(workspace);
    expect(() =>
      issuerWorkspaceSchema.parse({
        ...workspace,
        signature: 'prohibited'
      })
    ).toThrow();
    expect(() =>
      issuerWorkspaceSchema.parse({
        ...workspace,
        identityEvidence: 'prohibited'
      })
    ).toThrow();
  });

  it('opens a workspace from an approved template and replays exactly', () => {
    const approved = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: approvedTemplate
    });
    if (!approved.ok) throw new Error('Expected approval success.');

    const opened = transitionGateBIssuance(approved.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: workspace.template
    });
    expect(opened).toEqual({
      ok: true,
      state: {
        templates: approved.state.templates,
        templateHighWater: approved.state.templateHighWater,
        workspaces: { [workspace.workspaceId]: workspace },
        bundles: approved.state.bundles,
        simulations: approved.state.simulations
      },
      artifact: workspace
    });
    if (!opened.ok) throw new Error('Expected workspace success.');

    const replay = transitionGateBIssuance(opened.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: workspace.template
    });
    expect(replay).toEqual({
      ok: true,
      state: opened.state,
      artifact: workspace
    });
    expect(replay.state).toBe(opened.state);
  });

  it('rejects an unknown template without changing state', () => {
    const initial = createGateBIssuanceState();
    const result = transitionGateBIssuance(initial, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: workspace.template
    });

    expect(result).toEqual({
      ok: false,
      state: initial,
      error: { family: 'template_not_approved' }
    });
    expect(result.state).toBe(initial);
  });

  it('rejects a mismatched template hash without changing state', () => {
    const approved = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: approvedTemplate
    });
    if (!approved.ok) throw new Error('Expected approval success.');

    const result = transitionGateBIssuance(approved.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: { ...workspace.template, contentHash: 'b'.repeat(64) }
    });

    expect(result).toEqual({
      ok: false,
      state: approved.state,
      error: { family: 'template_identity_mismatch' }
    });
    expect(result.state).toBe(approved.state);
  });

  it('rejects workspace ID reuse across tenants or templates', () => {
    const otherTemplate = {
      ...approvedTemplate,
      templateVersion: '1.3.0',
      contentHash: 'b'.repeat(64)
    } as const;
    const firstApproval = transitionGateBIssuance(createGateBIssuanceState(), {
      kind: 'approve_template',
      template: approvedTemplate
    });
    if (!firstApproval.ok) throw new Error('Expected approval success.');
    const secondApproval = transitionGateBIssuance(firstApproval.state, {
      kind: 'approve_template',
      template: otherTemplate
    });
    if (!secondApproval.ok) throw new Error('Expected approval success.');
    const opened = transitionGateBIssuance(secondApproval.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: workspace.template
    });
    if (!opened.ok) throw new Error('Expected workspace success.');

    const otherTenant = transitionGateBIssuance(opened.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: 'tenant:other-issuer',
      template: workspace.template
    });
    expect(otherTenant).toEqual({
      ok: false,
      state: opened.state,
      error: { family: 'workspace_identity_conflict' }
    });
    expect(otherTenant.state).toBe(opened.state);

    const otherTemplateResult = transitionGateBIssuance(opened.state, {
      kind: 'open_workspace',
      workspaceId: workspace.workspaceId,
      tenantId: workspace.tenantId,
      template: {
        templateId: otherTemplate.templateId,
        templateVersion: otherTemplate.templateVersion,
        contentHash: otherTemplate.contentHash
      }
    });
    expect(otherTemplateResult).toEqual({
      ok: false,
      state: opened.state,
      error: { family: 'workspace_identity_conflict' }
    });
    expect(otherTemplateResult.state).toBe(opened.state);
  });
});

describe('Gate B unsigned deployment bundles', () => {
  it('treats inherited bundle keys as ordinary identifiers', () => {
    const command = {
      ...buildBundleCommand,
      bundleId: 'hasOwnProperty'
    } as const;
    const initial = createOpenedWorkspaceState();

    const created = transitionGateBIssuance(initial, command);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('Expected bundle success.');

    const replay = transitionGateBIssuance(created.state, command);
    expect(replay).toEqual({
      ok: true,
      state: created.state,
      artifact: created.artifact
    });
    if (!replay.ok) throw new Error('Expected bundle replay success.');
    expect(replay.artifact).toBe(created.artifact);

    const conflict = transitionGateBIssuance(created.state, {
      ...command,
      artifactHash: 'd'.repeat(64)
    });
    expect(conflict).toEqual({
      ok: false,
      state: created.state,
      error: { family: 'bundle_identity_conflict' }
    });
  });

  it('accepts strict unsigned local-synthetic bundle metadata', () => {
    expect(unsignedDeploymentBundleSchema.parse(unsignedBundle)).toEqual(
      unsignedBundle
    );
  });

  it('rejects sensitive and unknown bundle and command fields', () => {
    const rejectedArtifactFields = [
      'signer',
      'signature',
      'privateKey',
      'partnerSecret',
      'identityEvidence',
      'eligibility',
      'approvalClaim',
      'unexpected'
    ] as const;

    for (const field of rejectedArtifactFields) {
      expect(
        unsignedDeploymentBundleSchema.safeParse({
          ...unsignedBundle,
          [field]: 'prohibited'
        }).success
      ).toBe(false);
    }

    for (const [field, value] of [
      ...rejectedArtifactFields.map((field) => [field, 'prohibited'] as const),
      ['template', workspace.template],
      ['targetEnvironment', 'local_synthetic'],
      ['signed', false],
      ['deploymentEnabled', false]
    ] as const) {
      expect(
        buildUnsignedBundleCommandSchema.safeParse({
          ...buildBundleCommand,
          [field]: value
        }).success
      ).toBe(false);
    }
  });

  it('builds an unsigned bundle from the workspace template', () => {
    const initial = createOpenedWorkspaceState();
    const storedWorkspace = initial.workspaces[workspace.workspaceId];
    if (storedWorkspace === undefined) {
      throw new Error('Expected stored workspace.');
    }

    const result = transitionGateBIssuance(initial, buildBundleCommand);

    expect(result).toEqual({
      ok: true,
      state: {
        templates: initial.templates,
        templateHighWater: initial.templateHighWater,
        workspaces: initial.workspaces,
        bundles: { [unsignedBundle.bundleId]: unsignedBundle },
        simulations: initial.simulations
      },
      artifact: unsignedBundle
    });
    if (!result.ok || !('parametersHash' in result.artifact)) {
      throw new Error('Expected bundle success.');
    }
    expect(result.artifact.template).toBe(storedWorkspace.template);
    expect(result.state.templates).toBe(initial.templates);
    expect(result.state.templateHighWater).toBe(initial.templateHighWater);
    expect(result.state.workspaces).toBe(initial.workspaces);
  });

  it('accepts exact replay without changing the state reference', () => {
    const initial = createOpenedWorkspaceState();
    const first = transitionGateBIssuance(initial, buildBundleCommand);
    if (!first.ok) throw new Error('Expected bundle success.');

    const replay = transitionGateBIssuance(first.state, buildBundleCommand);

    expect(replay).toEqual({
      ok: true,
      state: first.state,
      artifact: unsignedBundle
    });
    expect(replay.state).toBe(first.state);
  });

  it('rejects changed hashes for an existing bundle ID', () => {
    const initial = createOpenedWorkspaceState();
    const first = transitionGateBIssuance(initial, buildBundleCommand);
    if (!first.ok) throw new Error('Expected bundle success.');

    for (const changedCommand of [
      { ...buildBundleCommand, parametersHash: 'd'.repeat(64) },
      { ...buildBundleCommand, artifactHash: 'd'.repeat(64) }
    ]) {
      const conflict = transitionGateBIssuance(first.state, changedCommand);
      expect(conflict).toEqual({
        ok: false,
        state: first.state,
        error: { family: 'bundle_identity_conflict' }
      });
      expect(conflict.state).toBe(first.state);
    }
  });

  it('rejects an unknown workspace without changing state', () => {
    const initial = createGateBIssuanceState();
    const result = transitionGateBIssuance(initial, buildBundleCommand);

    expect(result).toEqual({
      ok: false,
      state: initial,
      error: { family: 'workspace_not_found' }
    });
    expect(result.state).toBe(initial);
  });

  it('denies a different tenant without returning an artifact', () => {
    const initial = createOpenedWorkspaceState();
    const result = transitionGateBIssuance(initial, {
      ...buildBundleCommand,
      tenantId: 'tenant:other-issuer'
    });

    expect(result).toEqual({
      ok: false,
      state: initial,
      error: { family: 'tenant_access_denied' }
    });
    expect(result.state).toBe(initial);
    expect(result).not.toHaveProperty('artifact');
  });
});

describe('Gate B deterministic simulations', () => {
  it('treats inherited simulation keys as ordinary identifiers', () => {
    const command = {
      ...simulateBundleCommand,
      simulationId: 'constructor'
    } as const;
    const initial = createCompleteGateBState();

    const created = transitionGateBIssuance(initial, command);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('Expected simulation success.');

    const replay = transitionGateBIssuance(created.state, command);
    expect(replay).toEqual({
      ok: true,
      state: created.state,
      artifact: created.artifact
    });
    if (!replay.ok) throw new Error('Expected simulation replay success.');
    expect(replay.artifact).toBe(created.artifact);

    const conflict = transitionGateBIssuance(created.state, {
      ...command,
      bundleId: 'bundle:synthetic-issuer:2'
    });
    expect(conflict).toEqual({
      ok: false,
      state: created.state,
      error: { family: 'simulation_identity_conflict' }
    });
  });

  it('accepts strict simulation commands and result metadata', () => {
    const result = {
      simulationId: simulateBundleCommand.simulationId,
      tenantId: simulateBundleCommand.tenantId,
      workspaceId: simulateBundleCommand.workspaceId,
      bundleId: simulateBundleCommand.bundleId,
      status: 'passed',
      failureFamilies: [],
      deterministic: true,
      deploymentEnabled: false
    } as const;

    expect(simulateBundleCommandSchema.parse(simulateBundleCommand)).toEqual(
      simulateBundleCommand
    );
    expect(deterministicSimulationResultSchema.parse(result)).toEqual(result);
    expect(
      simulateBundleCommandSchema.safeParse({
        ...simulateBundleCommand,
        unexpected: 'prohibited'
      }).success
    ).toBe(false);
    expect(
      deterministicSimulationResultSchema.safeParse({
        ...result,
        signed: false
      }).success
    ).toBe(false);
  });

  it('rejects duplicate simulation failure families', () => {
    expect(
      deterministicSimulationResultSchema.safeParse({
        simulationId: simulateBundleCommand.simulationId,
        tenantId: simulateBundleCommand.tenantId,
        workspaceId: simulateBundleCommand.workspaceId,
        bundleId: simulateBundleCommand.bundleId,
        status: 'failed',
        failureFamilies: ['bundle_not_found', 'bundle_not_found'],
        deterministic: true,
        deploymentEnabled: false
      }).success
    ).toBe(false);
  });

  it('rejects simulation failure families outside canonical order', () => {
    expect(
      deterministicSimulationResultSchema.safeParse({
        simulationId: simulateBundleCommand.simulationId,
        tenantId: simulateBundleCommand.tenantId,
        workspaceId: simulateBundleCommand.workspaceId,
        bundleId: simulateBundleCommand.bundleId,
        status: 'failed',
        failureFamilies: ['bundle_not_found', 'workspace_not_found'],
        deterministic: true,
        deploymentEnabled: false
      }).success
    ).toBe(false);
  });

  it('rejects passed simulations with failures', () => {
    expect(
      deterministicSimulationResultSchema.safeParse({
        simulationId: simulateBundleCommand.simulationId,
        tenantId: simulateBundleCommand.tenantId,
        workspaceId: simulateBundleCommand.workspaceId,
        bundleId: simulateBundleCommand.bundleId,
        status: 'passed',
        failureFamilies: ['bundle_not_found'],
        deterministic: true,
        deploymentEnabled: false
      }).success
    ).toBe(false);
  });

  it('rejects failed simulations without failures', () => {
    expect(
      deterministicSimulationResultSchema.safeParse({
        simulationId: simulateBundleCommand.simulationId,
        tenantId: simulateBundleCommand.tenantId,
        workspaceId: simulateBundleCommand.workspaceId,
        bundleId: simulateBundleCommand.bundleId,
        status: 'failed',
        failureFamilies: [],
        deterministic: true,
        deploymentEnabled: false
      }).success
    ).toBe(false);
  });

  it('parses valid transition-generated simulation results', () => {
    const passed = transitionGateBIssuance(
      createCompleteGateBState(),
      simulateBundleCommand
    );
    const failed = transitionGateBIssuance(
      createGateBIssuanceState(),
      simulateBundleCommand
    );
    if (
      !passed.ok ||
      !('failureFamilies' in passed.artifact) ||
      !failed.ok ||
      !('failureFamilies' in failed.artifact)
    ) {
      throw new Error('Expected generated simulation results.');
    }

    expect(deterministicSimulationResultSchema.parse(passed.artifact)).toEqual(
      passed.artifact
    );
    expect(deterministicSimulationResultSchema.parse(failed.artifact)).toEqual(
      failed.artifact
    );
  });

  it('stores a deterministic passing result for a complete state', () => {
    const initial = createCompleteGateBState();
    const expectedResult = {
      simulationId: simulateBundleCommand.simulationId,
      tenantId: simulateBundleCommand.tenantId,
      workspaceId: simulateBundleCommand.workspaceId,
      bundleId: simulateBundleCommand.bundleId,
      status: 'passed',
      failureFamilies: [],
      deterministic: true,
      deploymentEnabled: false
    } as const;

    const result = transitionGateBIssuance(initial, simulateBundleCommand);

    expect(result).toEqual({
      ok: true,
      state: {
        ...initial,
        simulations: {
          [simulateBundleCommand.simulationId]: expectedResult
        }
      },
      artifact: expectedResult
    });
  });

  it('returns deeply equal results for deeply equal states and commands', () => {
    const leftState = createCompleteGateBState();
    const rightState = createCompleteGateBState();
    const leftCommand = { ...simulateBundleCommand };
    const rightCommand = { ...simulateBundleCommand };
    expect(leftState).toEqual(rightState);
    expect(leftCommand).toEqual(rightCommand);

    const left = transitionGateBIssuance(leftState, leftCommand);
    const right = transitionGateBIssuance(rightState, rightCommand);

    expect(left).toEqual(right);
  });

  it('replays exactly and rejects reuse of a simulation ID', () => {
    const first = transitionGateBIssuance(
      createCompleteGateBState(),
      simulateBundleCommand
    );
    if (!first.ok) throw new Error('Expected simulation success.');

    const replay = transitionGateBIssuance(first.state, simulateBundleCommand);
    expect(replay).toEqual({
      ok: true,
      state: first.state,
      artifact: first.artifact
    });
    expect(replay.state).toBe(first.state);
    if (!replay.ok) throw new Error('Expected replay success.');
    expect(replay.artifact).toBe(first.artifact);

    const conflict = transitionGateBIssuance(first.state, {
      ...simulateBundleCommand,
      bundleId: 'bundle:synthetic-issuer:2'
    });
    expect(conflict).toEqual({
      ok: false,
      state: first.state,
      error: { family: 'simulation_identity_conflict' }
    });
    expect(conflict.state).toBe(first.state);
  });

  it('emits each applicable failure family once in canonical order', () => {
    expect(simulationFailureFamilySchema.options).toEqual([
      'workspace_not_found',
      'bundle_not_found',
      'tenant_access_denied',
      'workspace_bundle_mismatch',
      'template_not_approved',
      'template_identity_mismatch'
    ]);

    const complete = createCompleteGateBState();
    const mismatchedBundle = {
      ...unsignedBundle,
      workspaceId: 'workspace:other-issuer'
    } as const;
    const hashMismatchedBundle = {
      ...unsignedBundle,
      template: { ...unsignedBundle.template, contentHash: 'd'.repeat(64) }
    };
    const cases = [
      {
        state: { ...complete, workspaces: {} },
        command: simulateBundleCommand,
        failureFamilies: ['workspace_not_found']
      },
      {
        state: { ...complete, bundles: {} },
        command: simulateBundleCommand,
        failureFamilies: ['bundle_not_found']
      },
      {
        state: complete,
        command: {
          ...simulateBundleCommand,
          tenantId: 'tenant:other-issuer'
        },
        failureFamilies: ['tenant_access_denied']
      },
      {
        state: {
          ...complete,
          bundles: { [unsignedBundle.bundleId]: mismatchedBundle }
        },
        command: simulateBundleCommand,
        failureFamilies: ['workspace_bundle_mismatch']
      },
      {
        state: { ...complete, templates: {} },
        command: simulateBundleCommand,
        failureFamilies: ['template_not_approved']
      },
      {
        state: {
          ...complete,
          bundles: { [unsignedBundle.bundleId]: hashMismatchedBundle }
        },
        command: simulateBundleCommand,
        failureFamilies: ['template_identity_mismatch']
      }
    ] as const;

    for (const testCase of cases) {
      const result = transitionGateBIssuance(testCase.state, testCase.command);
      expect(result).toEqual({
        ok: true,
        state: {
          ...testCase.state,
          simulations: {
            [simulateBundleCommand.simulationId]: {
              simulationId: simulateBundleCommand.simulationId,
              tenantId: testCase.command.tenantId,
              workspaceId: simulateBundleCommand.workspaceId,
              bundleId: simulateBundleCommand.bundleId,
              status: 'failed',
              failureFamilies: testCase.failureFamilies,
              deterministic: true,
              deploymentEnabled: false
            }
          }
        },
        artifact: {
          simulationId: simulateBundleCommand.simulationId,
          tenantId: testCase.command.tenantId,
          workspaceId: simulateBundleCommand.workspaceId,
          bundleId: simulateBundleCommand.bundleId,
          status: 'failed',
          failureFamilies: testCase.failureFamilies,
          deterministic: true,
          deploymentEnabled: false
        }
      });
    }
  });

  it('rejects separately approved workspace and bundle templates', () => {
    const complete = createCompleteGateBState();
    const otherApprovedTemplate = {
      ...approvedTemplate,
      templateVersion: '1.3.0',
      contentHash: 'd'.repeat(64)
    } as const;
    const approved = transitionGateBIssuance(complete, {
      kind: 'approve_template',
      template: otherApprovedTemplate
    });
    if (!approved.ok) throw new Error('Expected approval success.');

    const state = {
      ...approved.state,
      bundles: {
        [unsignedBundle.bundleId]: {
          ...unsignedBundle,
          template: {
            templateId: otherApprovedTemplate.templateId,
            templateVersion: otherApprovedTemplate.templateVersion,
            contentHash: otherApprovedTemplate.contentHash
          }
        }
      }
    };

    const result = transitionGateBIssuance(state, simulateBundleCommand);

    expect(result).toMatchObject({
      ok: true,
      artifact: {
        status: 'failed',
        failureFamilies: ['template_identity_mismatch']
      }
    });
  });

  it('orders multiple failures and deduplicates repeated checks', () => {
    const complete = createCompleteGateBState();
    const bundle = {
      ...unsignedBundle,
      workspaceId: 'workspace:other-issuer'
    } as const;
    const state = {
      ...complete,
      templates: {},
      bundles: { [unsignedBundle.bundleId]: bundle }
    };

    const result = transitionGateBIssuance(state, {
      ...simulateBundleCommand,
      tenantId: 'tenant:other-issuer'
    });

    expect(result).toMatchObject({
      ok: true,
      artifact: {
        status: 'failed',
        failureFamilies: [
          'tenant_access_denied',
          'workspace_bundle_mismatch',
          'template_not_approved'
        ],
        deterministic: true,
        deploymentEnabled: false
      }
    });
  });
});
