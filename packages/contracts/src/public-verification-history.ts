/// <reference types="node" />

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  schemaVersionSchema
} from './manifests.js';
import {
  publicFindingChallengeSchema,
  publicFindingCorrectionSchema,
  publicFindingModerationSignalSchema,
  publicFindingResponseSchema,
  publicFindingSchema
} from './public-verification.js';

const canonicalTimelineTimestampSchema = isoDateTimeSchema.refine(
  (value) => value === new Date(value).toISOString(),
  'Timeline entry timestamps must be canonical UTC.'
);

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const publicVerificationTimelineKindSchema = z.enum([
  'finding_opened',
  'response_recorded',
  'correction_proposed',
  'challenge_recorded',
  'moderation_signal_recorded'
]);

const publicVerificationTimelineSourceSchema = z.union([
  publicFindingSchema,
  publicFindingResponseSchema,
  publicFindingCorrectionSchema,
  publicFindingChallengeSchema,
  publicFindingModerationSignalSchema
]);

type PublicVerificationTimelineSource = z.infer<
  typeof publicVerificationTimelineSourceSchema
>;

const publicVerificationTimelineEntryInputSchema = z
  .object({
    finding: publicFindingSchema,
    record: publicVerificationTimelineSourceSchema
  })
  .strict()
  .superRefine((value, context) => {
    if (value.finding.state !== 'open') {
      context.addIssue({
        code: 'custom',
        path: ['finding', 'state'],
        message: 'Timeline entries require an open public finding.'
      });
    }
    const sourceFindingId =
      'findingId' in value.record ? value.record.findingId : value.record.id;
    if (sourceFindingId !== value.finding.id) {
      context.addIssue({
        code: 'custom',
        path: ['record'],
        message: 'Timeline source record must belong to the public finding.'
      });
    }
  });

const timelineSourceRecordIdSchema = z.union([
  z.string().regex(/^finding:[a-f0-9]{64}$/),
  z.string().regex(/^response:[a-f0-9]{64}$/),
  z.string().regex(/^correction:[a-f0-9]{64}$/),
  z.string().regex(/^challenge:[a-f0-9]{64}$/),
  z.string().regex(/^moderation-signal:[a-f0-9]{64}$/)
]);

const sourcePrefixes: Record<
  z.infer<typeof publicVerificationTimelineKindSchema>,
  string
> = {
  finding_opened: 'finding:',
  response_recorded: 'response:',
  correction_proposed: 'correction:',
  challenge_recorded: 'challenge:',
  moderation_signal_recorded: 'moderation-signal:'
};

export const publicVerificationTimelineEntrySchema = z
  .object({
    id: z.string().regex(/^timeline-entry:[a-f0-9]{64}$/),
    findingId: z.string().regex(/^finding:[a-f0-9]{64}$/),
    kind: publicVerificationTimelineKindSchema,
    sourceRecordId: timelineSourceRecordIdSchema,
    sourceRecordHash: canonicalSha256Schema,
    policyVersion: schemaVersionSchema,
    occurredAt: canonicalTimelineTimestampSchema,
    entryHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    if (!value.sourceRecordId.startsWith(sourcePrefixes[value.kind])) {
      context.addIssue({
        code: 'custom',
        path: ['sourceRecordId'],
        message: 'Timeline entry source record ID does not match its kind.'
      });
    }
    const { id, entryHash, ...content } = value;
    if (id !== `timeline-entry:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Public verification timeline entry ID is invalid.'
      });
    }
    if (entryHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['entryHash'],
        message: 'Public verification timeline entry hash does not match.'
      });
    }
  });

export type PublicVerificationTimelineEntry = Readonly<
  z.infer<typeof publicVerificationTimelineEntrySchema>
>;

const publicVerificationTimelineFindingIdSchema = z
  .string()
  .regex(/^finding:[a-f0-9]{64}$/);

type TimelineContent = {
  schemaVersion: '1.0.0';
  findingId: string;
  entries: PublicVerificationTimelineEntry[];
};

function compareTimelineEntries(
  left: PublicVerificationTimelineEntry,
  right: PublicVerificationTimelineEntry
): number {
  const timestampOrder = left.occurredAt.localeCompare(right.occurredAt);
  return timestampOrder === 0
    ? left.id.localeCompare(right.id)
    : timestampOrder;
}

function addTimelineIssues(
  value: Pick<TimelineContent, 'findingId' | 'entries'>,
  context: z.RefinementCtx,
  requireCanonicalOrder: boolean
): void {
  value.entries.forEach((entry, index) => {
    if (entry.findingId !== value.findingId) {
      context.addIssue({
        code: 'custom',
        path: ['entries', index, 'findingId'],
        message: 'Timeline entries must belong to the public finding.'
      });
    }
  });

  const entryIds = value.entries.map((entry) => entry.id);
  if (new Set(entryIds).size !== entryIds.length) {
    context.addIssue({
      code: 'custom',
      path: ['entries'],
      message: 'Timeline entry IDs must be unique.'
    });
  }

  const sourceRecordIds = value.entries.map((entry) => entry.sourceRecordId);
  if (new Set(sourceRecordIds).size !== sourceRecordIds.length) {
    context.addIssue({
      code: 'custom',
      path: ['entries'],
      message: 'Timeline source record IDs must be unique.'
    });
  }

  const openingEntries = value.entries.filter(
    (entry) => entry.kind === 'finding_opened'
  );
  if (openingEntries.length !== 1) {
    context.addIssue({
      code: 'custom',
      path: ['entries'],
      message: 'Timeline must contain exactly one finding-opened entry.'
    });
  } else {
    const opening = openingEntries[0]!;
    if (opening.sourceRecordId !== value.findingId) {
      context.addIssue({
        code: 'custom',
        path: ['entries'],
        message: 'Timeline opening entry must reference the public finding.'
      });
    }
    const firstCanonical = [...value.entries].sort(compareTimelineEntries)[0];
    if (firstCanonical?.id !== opening.id) {
      context.addIssue({
        code: 'custom',
        path: ['entries'],
        message: 'Timeline opening entry must be first.'
      });
    }
  }

  if (
    requireCanonicalOrder &&
    value.entries.some(
      (entry, index) =>
        index > 0 &&
        compareTimelineEntries(value.entries[index - 1]!, entry) > 0
    )
  ) {
    context.addIssue({
      code: 'custom',
      path: ['entries'],
      message: 'Timeline entries must be in canonical order.'
    });
  }
}

const publicVerificationTimelineInputSchema = z
  .object({
    findingId: publicVerificationTimelineFindingIdSchema,
    entries: z.array(publicVerificationTimelineEntrySchema).min(1)
  })
  .strict()
  .superRefine((value, context) => addTimelineIssues(value, context, false));

export const publicVerificationTimelineSchema = z
  .object({
    schemaVersion: z.literal('1.0.0'),
    findingId: publicVerificationTimelineFindingIdSchema,
    entries: z.array(publicVerificationTimelineEntrySchema).min(1),
    timelineHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    addTimelineIssues(value, context, true);
    const { timelineHash, ...content } = value;
    if (timelineHash !== sha256(content)) {
      context.addIssue({
        code: 'custom',
        path: ['timelineHash'],
        message: 'Public verification timeline hash does not match.'
      });
    }
  })
  .transform((value) => deepFreeze(value));

export type PublicVerificationTimeline = Readonly<
  z.infer<typeof publicVerificationTimelineSchema>
>;

function projectSource(record: PublicVerificationTimelineSource) {
  const sourceRecordHash =
    'signalHash' in record ? record.signalHash : record.evidenceHash;

  if ('respondedAt' in record) {
    return {
      kind: 'response_recorded' as const,
      sourceRecordId: record.id,
      sourceRecordHash,
      policyVersion: record.policyVersion,
      occurredAt: record.respondedAt
    };
  }
  if ('proposedAt' in record) {
    return {
      kind: 'correction_proposed' as const,
      sourceRecordId: record.id,
      sourceRecordHash,
      policyVersion: record.policyVersion,
      occurredAt: record.proposedAt
    };
  }
  if ('challengedAt' in record) {
    return {
      kind: 'challenge_recorded' as const,
      sourceRecordId: record.id,
      sourceRecordHash,
      policyVersion: record.policyVersion,
      occurredAt: record.challengedAt
    };
  }
  if ('signaledAt' in record) {
    return {
      kind: 'moderation_signal_recorded' as const,
      sourceRecordId: record.id,
      sourceRecordHash,
      policyVersion: record.policyVersion,
      occurredAt: record.signaledAt
    };
  }
  return {
    kind: 'finding_opened' as const,
    sourceRecordId: record.id,
    sourceRecordHash,
    policyVersion: record.policyVersion,
    occurredAt: record.openedAt
  };
}

export function createPublicVerificationTimelineEntry(
  input: unknown
): PublicVerificationTimelineEntry {
  const { finding, record } =
    publicVerificationTimelineEntryInputSchema.parse(input);
  const content = {
    findingId: finding.id,
    ...projectSource(record)
  };
  const id = `timeline-entry:${sha256(content)}`;
  return deepFreeze(
    publicVerificationTimelineEntrySchema.parse({
      id,
      ...content,
      entryHash: sha256({ id, ...content })
    })
  );
}

export function createPublicVerificationTimeline(
  input: unknown
): PublicVerificationTimeline {
  const parsed = publicVerificationTimelineInputSchema.parse(input);
  const content: TimelineContent = {
    schemaVersion: '1.0.0',
    findingId: parsed.findingId,
    entries: [...parsed.entries].sort(compareTimelineEntries)
  };
  return deepFreeze(
    publicVerificationTimelineSchema.parse({
      ...content,
      timelineHash: sha256(content)
    })
  );
}
