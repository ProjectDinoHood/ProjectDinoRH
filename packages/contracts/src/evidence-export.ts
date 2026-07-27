import { z } from 'zod';
import { operationalAlertSchema } from './alerts.js';
import { assetHistoryEventSchema } from './history.js';
import {
  isoDateTimeSchema,
  partialPublicAssetDossierInputSchema,
  publicAssetDossierCategories,
  publicAssetDossierInputSchema,
  publicAssetDossierSchema,
  type PublicAssetDossier,
  type PublicAssetDossierCategory,
  type PublicAssetDossierInput,
  type PublicDossierEvidence
} from './manifests.js';
import { assetSummarySchema, publicDocumentSchema } from './public.js';
import type { MaterialFact } from './public.js';

const maximumExportRecords = 100;
const maximumInputDepth = 12;
const maximumInputProperties = 2000;

export const passportEvidenceExportSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
    generatedAt: isoDateTimeSchema,
    asset: assetSummarySchema.strict(),
    documents: z.array(publicDocumentSchema).max(maximumExportRecords),
    alerts: z.array(operationalAlertSchema).max(maximumExportRecords),
    history: z.array(assetHistoryEventSchema).max(maximumExportRecords)
  })
  .strict()
  .superRefine((evidence, context) => {
    evidence.documents.forEach((document, index) => {
      if (document.assetId !== evidence.asset.id) {
        context.addIssue({
          code: 'custom',
          path: ['documents', index, 'assetId'],
          message: 'Document does not match the exported asset.'
        });
      }
    });
    evidence.alerts.forEach((alert, index) => {
      if (alert.assetId !== evidence.asset.id) {
        context.addIssue({
          code: 'custom',
          path: ['alerts', index, 'assetId'],
          message: 'Alert does not match the exported asset.'
        });
      }
    });
    evidence.history.forEach((event, index) => {
      if (event.assetId !== evidence.asset.id) {
        context.addIssue({
          code: 'custom',
          path: ['history', index, 'assetId'],
          message: 'History event does not match the exported asset.'
        });
      }
    });
  });

export type PassportEvidenceExport = z.infer<
  typeof passportEvidenceExportSchema
>;

export type PublicAssetDossierResult =
  | {
      ok: true;
      dossier: PublicAssetDossier;
      evidenceExport: PassportEvidenceExport;
    }
  | {
      ok: false;
      error: {
        family: 'public_asset_dossier_incomplete';
        missing: readonly PublicAssetDossierCategory[];
      };
    }
  | {
      ok: false;
      error: { family: 'public_asset_dossier_invalid' };
    };

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function invalidDossierResult(): PublicAssetDossierResult {
  return deepFreeze({
    ok: false,
    error: { family: 'public_asset_dossier_invalid' }
  });
}

function incompleteDossierResult(
  missing: PublicAssetDossierCategory[]
): PublicAssetDossierResult {
  return deepFreeze({
    ok: false,
    error: { family: 'public_asset_dossier_incomplete', missing }
  });
}

const dossierCategoryKeys = [
  ['asset', 'asset'],
  ['deployment', 'deployment'],
  ['issuer', 'issuer'],
  ['roles', 'roles'],
  ['supply', 'supply'],
  ['pause', 'pause'],
  ['policy', 'policy'],
  ['documents', 'documents'],
  ['publicationRights', 'publication_rights']
] as const satisfies readonly (readonly [string, PublicAssetDossierCategory])[];

function findMissingCategories(
  input: unknown
): PublicAssetDossierCategory[] | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return null;
  }

  const record = input as Record<string, unknown>;
  const missing = dossierCategoryKeys.flatMap(([key, category]) => {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return [category];
    }
    const value = record[key];
    if (value === undefined) {
      return [category];
    }
    if (
      (category === 'roles' ||
        category === 'documents' ||
        category === 'publication_rights') &&
      Array.isArray(value) &&
      value.length === 0
    ) {
      return [category];
    }
    return [];
  });

  return publicAssetDossierCategories.filter((category) =>
    missing.includes(category)
  );
}

function inspectPlainInput(
  value: unknown,
  depth: number,
  active: WeakSet<object>,
  state: { properties: number }
): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'undefined'
  ) {
    return;
  }
  if (typeof value !== 'object' || depth > maximumInputDepth) {
    throw new Error('Dossier input is not bounded plain data.');
  }

  const isArray = Array.isArray(value);
  const prototype = Reflect.getPrototypeOf(value);
  if (
    (isArray && prototype !== Array.prototype) ||
    (!isArray && prototype !== Object.prototype && prototype !== null)
  ) {
    throw new Error('Dossier input is not bounded plain data.');
  }
  if (active.has(value)) {
    throw new Error('Dossier input is cyclic.');
  }

  active.add(value);
  const keys = Reflect.ownKeys(value);
  state.properties += keys.length;
  if (state.properties > maximumInputProperties) {
    throw new Error('Dossier input exceeds the property bound.');
  }

  keys.forEach((key) => {
    if (typeof key === 'symbol') {
      throw new Error('Dossier input contains a symbol key.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      descriptor.get !== undefined ||
      descriptor.set !== undefined ||
      (!descriptor.enumerable && !(isArray && key === 'length'))
    ) {
      throw new Error('Dossier input contains an unsafe property.');
    }
    inspectPlainInput(descriptor.value, depth + 1, active, state);
  });
  active.delete(value);
}

function inspectAndCloneInput(input: unknown): unknown {
  inspectPlainInput(input, 0, new WeakSet<object>(), { properties: 0 });
  return structuredClone(input);
}

function compareCanonicalText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareById(left: { id: string }, right: { id: string }): number {
  return compareCanonicalText(left.id, right.id);
}

function evidenceFact(
  category: MaterialFact['category'],
  label: string,
  value: string,
  evidence: PublicDossierEvidence
): MaterialFact {
  return {
    category,
    label,
    value,
    source: evidence.source,
    observedAt: evidence.observedAt,
    reference: evidence.reference
  };
}

function buildFacts(input: PublicAssetDossierInput): MaterialFact[] {
  return [
    evidenceFact(
      'issuer',
      'Asset declaration',
      input.asset.assetId,
      input.asset.evidence
    ),
    evidenceFact(
      'contract',
      'Deployed contract',
      input.deployment.contractAddress,
      input.deployment.evidence
    ),
    evidenceFact(
      'contract',
      'Contract code hash',
      input.deployment.codeHash,
      input.deployment.evidence
    ),
    evidenceFact(
      'issuer',
      'Issuer declaration',
      `${input.issuer.issuerId}:${input.issuer.name}`,
      input.issuer.evidence
    ),
    ...input.roles.map((role) =>
      evidenceFact('role', `Role: ${role.role}`, role.address, role.evidence)
    ),
    evidenceFact(
      'supply',
      'Total supply',
      input.supply.totalSupply,
      input.supply.evidence
    ),
    evidenceFact(
      'supply',
      'Decimals',
      String(input.supply.decimals),
      input.supply.evidence
    ),
    evidenceFact(
      'policy',
      'Pause state',
      input.pause.status,
      input.pause.evidence
    ),
    evidenceFact(
      'policy',
      'Public policy rules hash',
      input.policy.rulesHash,
      input.policy.evidence
    )
  ].sort(
    (left, right) =>
      compareCanonicalText(left.category, right.category) ||
      compareCanonicalText(left.label, right.label) ||
      compareCanonicalText(left.reference ?? '', right.reference ?? '')
  );
}

function validateDossierTime(input: PublicAssetDossierInput, now: Date): void {
  const currentTime = now.getTime();
  if (!Number.isFinite(currentTime)) {
    throw new Error('Invalid semantic time.');
  }

  const evidence: PublicDossierEvidence[] = [
    input.asset.evidence,
    input.deployment.evidence,
    input.issuer.evidence,
    ...input.roles.map((role) => role.evidence),
    input.supply.evidence,
    input.pause.evidence,
    input.policy.evidence,
    ...input.publicationRights.map((rights) => rights.evidence)
  ];

  evidence.forEach((item) => {
    const observedAt = Date.parse(item.observedAt);
    const expiresAt = Date.parse(item.expiresAt);
    if (
      observedAt > currentTime ||
      expiresAt <= observedAt ||
      expiresAt <= currentTime
    ) {
      throw new Error('Dossier evidence is not current.');
    }
  });

  input.documents.forEach((document) => {
    if (Date.parse(document.publishedAt) > currentTime) {
      throw new Error('Document publication is in the future.');
    }
  });
}

export function createPublicAssetDossier(
  input: unknown,
  now: Date
): PublicAssetDossierResult {
  try {
    const detachedInput = inspectAndCloneInput(input);
    if (
      !partialPublicAssetDossierInputSchema.safeParse(detachedInput).success
    ) {
      return invalidDossierResult();
    }
    const missing = findMissingCategories(detachedInput);
    if (missing === null) {
      return invalidDossierResult();
    }
    if (missing.length > 0) {
      return incompleteDossierResult(missing);
    }

    const parsed = publicAssetDossierInputSchema.parse(detachedInput);
    validateDossierTime(parsed, now);
    const generatedAt = now.toISOString();
    const canonicalInput = {
      ...parsed,
      roles: [...parsed.roles].sort(compareById),
      documents: [...parsed.documents].sort(compareById),
      publicationRights: [...parsed.publicationRights].sort(compareById)
    };
    const dossier = publicAssetDossierSchema.parse({
      schemaVersion: '1.0.0',
      generatedAt,
      ...canonicalInput,
      officialRecord: {
        status: 'unavailable',
        decisionReference: 'A-03'
      }
    });
    const evidenceExport = passportEvidenceExportSchema.parse({
      schemaVersion: '1.0.0',
      generatedAt,
      asset: {
        id: canonicalInput.asset.assetId,
        name: canonicalInput.asset.name,
        symbol: canonicalInput.asset.symbol,
        chainId: canonicalInput.asset.network.chainId,
        contractAddress: canonicalInput.asset.contractAddress,
        status: canonicalInput.pause.status,
        facts: buildFacts(canonicalInput)
      },
      documents: canonicalInput.documents,
      alerts: [],
      history: []
    });

    return deepFreeze({ ok: true, dossier, evidenceExport });
  } catch {
    return invalidDossierResult();
  }
}
