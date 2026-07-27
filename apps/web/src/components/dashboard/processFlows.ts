import type { LucideIcon } from 'lucide-react';
import {
  FileText,
  Hash,
  PenTool,
  Radio,
  ShieldCheck,
  Database,
  Download,
  KeyRound,
  AlertTriangle,
  GitBranch,
  Send,
  Search,
  Package,
  Trash2,
  Wallet,
  CheckCircle2,
  Link2,
  ScanSearch,
  Anchor,
  FileSignature
} from 'lucide-react';

export type StepKind =
  'log' | 'hash' | 'sign' | 'broadcast' | 'file' | 'query' | 'match' | 'anchor';

export interface ProcessStep {
  key: string;
  title: string;
  detail: string;
  Icon: LucideIcon;
  kind: StepKind;
  /** ms this step visibly runs */
  duration?: number;
  /** short strings streamed into the "console" pane */
  stream: string[];
}

export interface ProcessFlow {
  id: string;
  title: string;
  eyebrow: string;
  subtitle: string;
  finalTitle: string;
  finalDetail: string;
  finalHash?: string;
  accent?: string;
  steps: ProcessStep[];
}

const rndHash = (prefix = '0x') => {
  const chars = 'abcdef0123456789';
  let s = prefix;
  for (let i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * 16)];
  s += '…';
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * 16)];
  return s;
};

/* ------------------------------------------------------------------ */
/*  Flow factories                                                     */
/* ------------------------------------------------------------------ */

export function anchorFlow(record = 'TREASURY-2026Q3'): ProcessFlow {
  const h = rndHash();
  return {
    id: 'anchor',
    title: 'Anchor record',
    eyebrow: 'Submit → Hash → Sign → Broadcast → Finalize',
    subtitle: `Publishing a tamper-evident anchor for ${record} to Robinhood Chain.`,
    finalTitle: 'Record anchored',
    finalDetail: `Immutable reference ${h} written to block 4,182,910. The underlying transaction stays with the submitting organization.`,
    finalHash: h,
    steps: [
      {
        key: 'submit',
        title: 'Fetch submission',
        detail: `Reading RecordSeries ${record}`,
        Icon: FileText,
        kind: 'query',
        duration: 900,
        stream: [
          `GET /records/${record}`,
          'authorised-org: acme-custody',
          '42 rows · 6 evidence attachments',
          'schema ✓ passes v2.0'
        ]
      },
      {
        key: 'hash',
        title: 'Hash evidence pack',
        detail: 'SHA-256 over normalized payload',
        Icon: Hash,
        kind: 'hash',
        duration: 1200,
        stream: [
          'normalize-json …',
          'canonicalize …',
          'sha256(evidence[0..5])',
          `merkle-root: ${rndHash('bafk')}`,
          '✓ hash pinned to IPFS'
        ]
      },
      {
        key: 'sign',
        title: 'Sign attestation',
        detail: 'Wallet-signed Ed25519 attestation',
        Icon: PenTool,
        kind: 'sign',
        duration: 1100,
        stream: [
          'prompting wallet…',
          'signer: 0x77ab…9021',
          'ed25519 signature captured',
          '✓ attestation attached'
        ]
      },
      {
        key: 'broadcast',
        title: 'Broadcast to chain',
        detail: 'Robinhood Chain proof anchor',
        Icon: Radio,
        kind: 'broadcast',
        duration: 1400,
        stream: [
          'mempool ← tx anchor',
          'peers 184/190',
          'block 4,182,908 · seen',
          'block 4,182,910 · finalized'
        ]
      },
      {
        key: 'finalize',
        title: 'Publish to explorer',
        detail: 'Public read-only reference',
        Icon: Anchor,
        kind: 'anchor',
        duration: 900,
        stream: [
          `/records/${h}`,
          'public view: enabled',
          'audit trail: append-only',
          '✓ done'
        ]
      }
    ]
  };
}

export function verifyFlow(
  record = '0x9a4f…c210',
  org = 'Acme Custody'
): ProcessFlow {
  const h = rndHash();
  return {
    id: 'verify',
    title: 'Verify submission',
    eyebrow: 'Fetch → Recompute → Cross-check → Attest → Anchor',
    subtitle: `Independent verifier review of ${record} · ${org}.`,
    finalTitle: 'Verification anchored',
    finalDetail: `Your attestation ${h} joined the record's append-only trail. Bounty escrow moves on consensus.`,
    finalHash: h,
    steps: [
      {
        key: 'fetch',
        title: 'Fetch record + evidence',
        detail: 'Pull anchored payload from chain',
        Icon: ScanSearch,
        kind: 'query',
        duration: 900,
        stream: [
          `GET /records/${record}`,
          '6 evidence CIDs resolved',
          'IPFS pin ✓',
          'source-refs loaded'
        ]
      },
      {
        key: 'hash',
        title: 'Recompute hashes',
        detail: 'Confirm SHA-256 matches anchor',
        Icon: Hash,
        kind: 'hash',
        duration: 1100,
        stream: [
          'sha256(evidence[0]) ✓',
          'sha256(evidence[1]) ✓',
          'sha256(evidence[2]) ✓',
          'merkle-root matches on-chain'
        ]
      },
      {
        key: 'match',
        title: 'Cross-source check',
        detail: 'Compare against 3rd-party feeds',
        Icon: GitBranch,
        kind: 'match',
        duration: 1300,
        stream: [
          'fetching registry-a…',
          'fetching registry-b…',
          'timestamps within ±2s',
          'amount reconciles · 96% match'
        ]
      },
      {
        key: 'sign',
        title: 'Sign attestation',
        detail: 'Verifier-signed decision',
        Icon: FileSignature,
        kind: 'sign',
        duration: 1000,
        stream: [
          'prompting wallet…',
          'decision: sign-off',
          'ed25519 signature captured',
          '✓ attestation packaged'
        ]
      },
      {
        key: 'broadcast',
        title: 'Anchor attestation',
        detail: 'Adds to record\u2019s append-only trail',
        Icon: Radio,
        kind: 'broadcast',
        duration: 1100,
        stream: [
          'mempool ← attestation',
          'block 4,182,914 · finalized',
          'escrow → pending consensus',
          '✓ done'
        ]
      }
    ]
  };
}

export function disputeFlow(record = '0x9a4f…de51'): ProcessFlow {
  const id = 'D-' + Math.floor(4800 + Math.random() * 200);
  return {
    id: 'dispute',
    title: 'Raise dispute',
    eyebrow: 'Cite → Package evidence → Sign → Broadcast → Notify org',
    subtitle: `Flag an inconsistency on ${record}. The original record is never overwritten - a correction record anchors alongside it.`,
    finalTitle: 'Dispute anchored',
    finalDetail: `${id} filed against ${record}. Submitting organization has 24h to respond with correction or contest.`,
    steps: [
      {
        key: 'cite',
        title: 'Cite the field',
        detail: 'Point to the exact row / field in dispute',
        Icon: Search,
        kind: 'query',
        duration: 900,
        stream: [
          `field: settled_at`,
          `expected: 2026-07-11T04:12:11Z`,
          `submitted: 2026-07-11T04:14:03Z`,
          'delta: 1m52s'
        ]
      },
      {
        key: 'evidence',
        title: 'Attach evidence',
        detail: 'External source references + hash',
        Icon: FileText,
        kind: 'file',
        duration: 1000,
        stream: [
          'add: bank-statement-0711.pdf',
          'sha256 ✓',
          'CID pinned',
          'add: source-feed-snapshot.json'
        ]
      },
      {
        key: 'sign',
        title: 'Sign dispute',
        detail: 'Wallet-signed flag',
        Icon: PenTool,
        kind: 'sign',
        duration: 1000,
        stream: [
          'prompting wallet…',
          'signer: 0x21ad…44f0',
          'ed25519 signature captured'
        ]
      },
      {
        key: 'broadcast',
        title: 'Broadcast',
        detail: 'Anchored as append-only correction request',
        Icon: Radio,
        kind: 'broadcast',
        duration: 1100,
        stream: [
          `open-dispute id=${id}`,
          'block 4,182,918 · finalized',
          'notify: org-acme-custody'
        ]
      },
      {
        key: 'notify',
        title: 'Notify org',
        detail: 'Response window opens',
        Icon: Send,
        kind: 'broadcast',
        duration: 800,
        stream: [
          'webhook → acme-custody: 200 OK',
          'inbox banner posted',
          'response window: 24h'
        ]
      }
    ]
  };
}

export function correctionFlow(record = '0xa1c5…7c02'): ProcessFlow {
  const h = rndHash();
  return {
    id: 'correction',
    title: 'Anchor correction',
    eyebrow: 'Fetch original → Draft delta → Sign → Anchor',
    subtitle: `A correction record for ${record} anchors alongside the original. Nothing is deleted - only added.`,
    finalTitle: 'Correction published',
    finalDetail: `Correction ${h} linked to the original. Both are visible in the public explorer.`,
    finalHash: h,
    steps: [
      {
        key: 'fetch',
        title: 'Fetch original',
        detail: 'Pull immutable record',
        Icon: ScanSearch,
        kind: 'query',
        duration: 900,
        stream: [
          `GET /records/${record}`,
          'original merkle root loaded',
          'audit-trail: 4 events'
        ]
      },
      {
        key: 'diff',
        title: 'Draft delta',
        detail: 'Only the changed fields',
        Icon: GitBranch,
        kind: 'match',
        duration: 1000,
        stream: [
          'field: settled_at ← 2026-07-11T04:14:03Z → 2026-07-11T04:12:11Z',
          'reason: timestamp-mismatch-D-4820',
          'schema ✓ passes v2.0'
        ]
      },
      {
        key: 'sign',
        title: 'Sign correction',
        detail: 'Org-signed correction attestation',
        Icon: FileSignature,
        kind: 'sign',
        duration: 900,
        stream: [
          'prompting wallet…',
          'signer: org:meridian-trust',
          'ed25519 signature captured'
        ]
      },
      {
        key: 'anchor',
        title: 'Anchor correction',
        detail: 'Append to record trail',
        Icon: Anchor,
        kind: 'anchor',
        duration: 1100,
        stream: [
          'mempool ← correction',
          'block 4,182,922 · finalized',
          `correction-hash: ${h}`,
          '✓ done'
        ]
      }
    ]
  };
}

export function exportAuditFlow(): ProcessFlow {
  const h = rndHash('0xf0');
  return {
    id: 'export-audit',
    title: 'Export signed audit',
    eyebrow: 'Query → Build merkle → Sign → Bundle → Download',
    subtitle:
      'A cryptographically signed PDF + JSON bundle covering the selected range. Verifiable by anyone.',
    finalTitle: 'Audit bundle ready',
    finalDetail: `Signed with your verifier key. Merkle root ${h}. Save the PDF + .json alongside - both are needed to reverify.`,
    finalHash: h,
    steps: [
      {
        key: 'range',
        title: 'Query range',
        detail: 'Last 24h · all event types',
        Icon: Search,
        kind: 'query',
        duration: 900,
        stream: [
          'range: 2026-07-12T04:00Z → 2026-07-13T04:00Z',
          'events: 1,208,441',
          'orgs: 184 · verifiers: 62'
        ]
      },
      {
        key: 'merkle',
        title: 'Build merkle',
        detail: 'Deterministic tree over events',
        Icon: Hash,
        kind: 'hash',
        duration: 1200,
        stream: ['leaf-hash × 1,208,441', 'levels: 21', `root: ${h}`]
      },
      {
        key: 'sign',
        title: 'Sign bundle',
        detail: 'Ed25519 over merkle root',
        Icon: PenTool,
        kind: 'sign',
        duration: 900,
        stream: [
          'prompting wallet…',
          'signer: verifier:0x21ad…44f0',
          'signature captured'
        ]
      },
      {
        key: 'pdf',
        title: 'Render PDF + JSON',
        detail: 'Human + machine readable',
        Icon: FileText,
        kind: 'file',
        duration: 1000,
        stream: ['rendering audit.pdf …', 'writing audit.json …', 'checksum ✓']
      },
      {
        key: 'dl',
        title: 'Deliver',
        detail: 'Download starts automatically',
        Icon: Download,
        kind: 'broadcast',
        duration: 700,
        stream: ['audit-2026-07-13.zip · 3.4 MB', '✓ handed to browser']
      }
    ]
  };
}

export function exportCsvFlow(rowCount = 32): ProcessFlow {
  return {
    id: 'export-csv',
    title: 'Export records',
    eyebrow: 'Query → Filter → Package → Download',
    subtitle: `Packaging ${rowCount} anchored records as CSV with proof references.`,
    finalTitle: 'CSV exported',
    finalDetail: `${rowCount} rows · includes tx hash, merkle proof URL, and evidence CIDs.`,
    steps: [
      {
        key: 'q',
        title: 'Query records',
        detail: 'Apply active filters',
        Icon: Search,
        kind: 'query',
        duration: 800,
        stream: [
          `SELECT * FROM records WHERE status IN (…)`,
          `matched: ${rowCount}`
        ]
      },
      {
        key: 'proof',
        title: 'Attach proofs',
        detail: 'Merkle branch per row',
        Icon: Hash,
        kind: 'hash',
        duration: 1000,
        stream: ['branch depth: 21', `${rowCount} proofs generated`]
      },
      {
        key: 'pack',
        title: 'Package CSV',
        detail: 'UTF-8 · quoted',
        Icon: Package,
        kind: 'file',
        duration: 800,
        stream: ['writing records.csv …', 'bytes: 148,220']
      },
      {
        key: 'dl',
        title: 'Deliver',
        detail: 'Handed to browser',
        Icon: Download,
        kind: 'broadcast',
        duration: 600,
        stream: ['✓ download started']
      }
    ]
  };
}

export function generateKeyFlow(name = 'new-key'): ProcessFlow {
  const key =
    'sk_live_' +
    Math.random().toString(36).slice(2, 10) +
    '…' +
    Math.random().toString(36).slice(2, 6);
  return {
    id: 'generate-key',
    title: 'Generate API key',
    eyebrow: 'Name → Scopes → Sign → Reveal once',
    subtitle: `Creating "${name}". You will see the full key exactly once.`,
    finalTitle: 'Key issued',
    finalDetail: `${key}\n\nCopy it now - it will not be shown again. Rotate any time from API → Active keys.`,
    finalHash: key,
    steps: [
      {
        key: 'scope',
        title: 'Define scopes',
        detail: 'records:read · records:write · verify',
        Icon: ShieldCheck,
        kind: 'query',
        duration: 800,
        stream: [
          'scopes: records:read',
          'scopes: records:write',
          'scopes: verify:signoff'
        ]
      },
      {
        key: 'gen',
        title: 'Generate secret',
        detail: '256-bit random · HKDF',
        Icon: KeyRound,
        kind: 'hash',
        duration: 900,
        stream: [
          'csprng → 256 bits',
          'HKDF-SHA256 derive',
          `prefix: ${key.slice(0, 12)}…`
        ]
      },
      {
        key: 'sign',
        title: 'Sign issuance',
        detail: 'Org-signed key record',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['signer: org:acme-custody', 'signature ✓']
      },
      {
        key: 'store',
        title: 'Store hashed',
        detail: 'Only the hash is retained',
        Icon: Database,
        kind: 'file',
        duration: 700,
        stream: ['argon2id(key)', 'stored server-side']
      }
    ]
  };
}

export function revokeKeyFlow(keyName: string): ProcessFlow {
  return {
    id: 'revoke-key',
    title: 'Revoke API key',
    eyebrow: 'Confirm → Sign → Broadcast → Invalidate',
    subtitle: `${keyName} will stop authenticating immediately across all edges.`,
    finalTitle: 'Key revoked',
    finalDetail: `${keyName} is dead. Any in-flight requests fail with 401. Audit log updated.`,
    steps: [
      {
        key: 'confirm',
        title: 'Confirm target',
        detail: `key: ${keyName}`,
        Icon: AlertTriangle,
        kind: 'query',
        duration: 700,
        stream: [`target: ${keyName}`, 'live traffic: 42 rps']
      },
      {
        key: 'sign',
        title: 'Sign revocation',
        detail: 'Org-signed revocation record',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['prompting wallet…', 'signature ✓']
      },
      {
        key: 'edge',
        title: 'Push to edges',
        detail: 'Propagate deny-list globally',
        Icon: Radio,
        kind: 'broadcast',
        duration: 1000,
        stream: [
          'edge-us-east ✓',
          'edge-eu-west ✓',
          'edge-ap-se ✓',
          'propagation: 340ms'
        ]
      },
      {
        key: 'wipe',
        title: 'Invalidate',
        detail: 'Server-side hash wiped',
        Icon: Trash2,
        kind: 'file',
        duration: 700,
        stream: ['delete hash', '✓ done']
      }
    ]
  };
}

export function sendWebhookFlow(event = 'record.anchored'): ProcessFlow {
  return {
    id: 'send-webhook',
    title: 'Send test webhook',
    eyebrow: 'Payload → Sign → POST → Verify signature',
    subtitle: `Firing a signed ${event} event to your configured endpoint.`,
    finalTitle: 'Webhook delivered',
    finalDetail: `200 OK in 12ms · signature verified round-trip.`,
    steps: [
      {
        key: 'payload',
        title: 'Compose payload',
        detail: `event: ${event}`,
        Icon: FileText,
        kind: 'file',
        duration: 700,
        stream: [
          `event: ${event}`,
          `id: evt_${Math.random().toString(36).slice(2, 10)}`,
          'ts: now()'
        ]
      },
      {
        key: 'sign',
        title: 'Sign payload',
        detail: 'HMAC-SHA256 with webhook secret',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['hmac-sha256 …', 'X-Dino-Signature attached']
      },
      {
        key: 'post',
        title: 'POST to endpoint',
        detail: 'https://your-app.io/hook',
        Icon: Send,
        kind: 'broadcast',
        duration: 900,
        stream: ['connecting …', 'sent 1.2 KB', 'response: 200 OK (12ms)']
      },
      {
        key: 'verify',
        title: 'Verify signature',
        detail: 'Round-trip verify',
        Icon: ShieldCheck,
        kind: 'sign',
        duration: 600,
        stream: ['verify(X-Dino-Signature) ✓']
      }
    ]
  };
}

export function upgradeTierFlow(): ProcessFlow {
  return {
    id: 'upgrade',
    title: 'Upgrade rate tier',
    eyebrow: 'Quote → Confirm → Bill → Enable',
    subtitle: 'Move from Pro (10k req/min) to Enterprise (100k req/min).',
    finalTitle: 'Enterprise tier live',
    finalDetail:
      'New ceiling: 100,000 req/min. Overages billed hourly. Sales rep will follow up.',
    steps: [
      {
        key: 'quote',
        title: 'Fetch quote',
        detail: 'Usage-based pricing',
        Icon: Search,
        kind: 'query',
        duration: 800,
        stream: [
          'tier: enterprise',
          'ceiling: 100k rpm',
          'monthly: $2,400 + usage'
        ]
      },
      {
        key: 'confirm',
        title: 'Confirm',
        detail: 'Signed by billing admin',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['signer: billing:0x02ab…c40e', 'signature ✓']
      },
      {
        key: 'bill',
        title: 'Update billing',
        detail: 'Card on file · $2,400',
        Icon: Database,
        kind: 'file',
        duration: 900,
        stream: ['charge ok', 'invoice INV-9021', '✓ receipt emailed']
      },
      {
        key: 'enable',
        title: 'Push new limits',
        detail: 'Global edge update',
        Icon: Radio,
        kind: 'broadcast',
        duration: 800,
        stream: ['edge-us-east ✓', 'edge-eu-west ✓', 'edge-ap-se ✓']
      }
    ]
  };
}

export function connectWalletFlow(wallet = 'MetaMask'): ProcessFlow {
  const addr = '0x9a4f83b1c210' + Math.random().toString(36).slice(2, 4);
  return {
    id: 'connect-wallet',
    title: `Connect ${wallet}`,
    eyebrow: 'Detect → Request → Sign challenge → Session',
    subtitle: 'This is a demo session. No real signature is captured.',
    finalTitle: `${wallet} connected`,
    finalDetail: `Signed in as ${addr.slice(0, 6)}…${addr.slice(-4)}. Session active for 24h.`,
    finalHash: addr,
    steps: [
      {
        key: 'detect',
        title: 'Detect wallet',
        detail: `Looking for ${wallet}`,
        Icon: Wallet,
        kind: 'query',
        duration: 600,
        stream: [`window.ethereum? ✓`, `provider: ${wallet}`]
      },
      {
        key: 'request',
        title: 'Request accounts',
        detail: 'User approves in extension',
        Icon: Search,
        kind: 'query',
        duration: 800,
        stream: [
          'eth_requestAccounts',
          `account: ${addr.slice(0, 6)}…${addr.slice(-4)}`
        ]
      },
      {
        key: 'sign',
        title: 'Sign challenge',
        detail: 'Prove ownership · SIWE-style',
        Icon: PenTool,
        kind: 'sign',
        duration: 900,
        stream: ['nonce fetched', 'signing message …', 'signature ✓']
      },
      {
        key: 'session',
        title: 'Open session',
        detail: '24h · verifier scope',
        Icon: Link2,
        kind: 'broadcast',
        duration: 700,
        stream: ['session token issued', 'scope: verifier', '✓ signed in']
      }
    ]
  };
}

export function shareViewFlow(): ProcessFlow {
  const id = 'view_' + Math.random().toString(36).slice(2, 8);
  const url = `https://explorer.projectdino.xyz/v/${id}`;
  return {
    id: 'share-view',
    title: 'Share explorer view',
    eyebrow: 'Snapshot → Sign → Publish → Copy URL',
    subtitle: 'Anyone with the link can see the same public view - read-only.',
    finalTitle: 'Link ready',
    finalDetail: `${url}\n\nCopied to your clipboard.`,
    finalHash: url,
    steps: [
      {
        key: 'snap',
        title: 'Snapshot filters',
        detail: 'Encode current view state',
        Icon: ScanSearch,
        kind: 'query',
        duration: 700,
        stream: ['filters ✓', 'sort ✓', 'range ✓']
      },
      {
        key: 'sign',
        title: 'Sign view',
        detail: 'Immutable snapshot ID',
        Icon: PenTool,
        kind: 'sign',
        duration: 700,
        stream: [`id: ${id}`, 'signature ✓']
      },
      {
        key: 'pub',
        title: 'Publish',
        detail: 'CDN edge caches globally',
        Icon: Radio,
        kind: 'broadcast',
        duration: 800,
        stream: ['edge push ✓', 'cache: 5min']
      },
      {
        key: 'copy',
        title: 'Copy link',
        detail: 'Clipboard write',
        Icon: CheckCircle2,
        kind: 'file',
        duration: 500,
        stream: [`clipboard ← ${url}`]
      }
    ]
  };
}

export function inspectEvidenceFlow(name: string): ProcessFlow {
  return {
    id: 'inspect-evidence',
    title: `Open ${name}`,
    eyebrow: 'Resolve CID → Fetch → Verify hash → Render',
    subtitle:
      'Evidence artifacts are content-addressed. Rendering happens after hash verification.',
    finalTitle: 'Evidence verified',
    finalDetail: `${name} rendered · SHA-256 matches anchored hash.`,
    steps: [
      {
        key: 'cid',
        title: 'Resolve CID',
        detail: 'IPFS content ID',
        Icon: Search,
        kind: 'query',
        duration: 700,
        stream: ['cid: bafkrei…w3q4', 'peers: 6']
      },
      {
        key: 'fetch',
        title: 'Fetch bytes',
        detail: 'Streamed from pinner',
        Icon: Download,
        kind: 'file',
        duration: 900,
        stream: ['bytes: 218,914', 'stream ok']
      },
      {
        key: 'hash',
        title: 'Verify SHA-256',
        detail: 'Match against anchor',
        Icon: Hash,
        kind: 'hash',
        duration: 800,
        stream: ['sha256 …', '✓ matches anchor']
      },
      {
        key: 'render',
        title: 'Render safely',
        detail: 'Sandboxed viewer',
        Icon: FileText,
        kind: 'broadcast',
        duration: 600,
        stream: ['sandbox ok', '✓ shown']
      }
    ]
  };
}

export function saveProfileFlow(org: string): ProcessFlow {
  return {
    id: 'save-profile',
    title: 'Save organisation profile',
    eyebrow: 'Validate → Sign → Anchor → Publish',
    subtitle: `Publishing updated profile for ${org}. The profile hash is anchored on-chain.`,
    finalTitle: 'Profile updated',
    finalDetail:
      'Public directory refreshed. Previous profile version stays viewable in history.',
    steps: [
      {
        key: 'validate',
        title: 'Validate fields',
        detail: 'Schema + uniqueness',
        Icon: ShieldCheck,
        kind: 'query',
        duration: 700,
        stream: ['schema ✓', 'org-slug available', 'email verified']
      },
      {
        key: 'sign',
        title: 'Sign profile',
        detail: 'Org key attestation',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['prompting wallet…', 'signature ✓']
      },
      {
        key: 'anchor',
        title: 'Anchor hash',
        detail: 'sha256(profile.json)',
        Icon: Anchor,
        kind: 'anchor',
        duration: 900,
        stream: ['sha256 ✓', 'block 4,182,930 · finalized']
      },
      {
        key: 'pub',
        title: 'Publish',
        detail: 'CDN + directory index',
        Icon: Radio,
        kind: 'broadcast',
        duration: 700,
        stream: ['edge push ✓', 'directory index refreshed']
      }
    ]
  };
}

export function withdrawFlow(amount = '2,481 DINO'): ProcessFlow {
  return {
    id: 'withdraw',
    title: 'Withdraw earnings',
    eyebrow: 'Check balance → Sign → Broadcast → Confirm',
    subtitle: `Moving ${amount} to your linked payout wallet.`,
    finalTitle: 'Withdrawal broadcast',
    finalDetail: `${amount} en route to 0x9a4f…c210. Confirmation in ~12s.`,
    steps: [
      {
        key: 'bal',
        title: 'Check balance',
        detail: 'Available vs escrowed',
        Icon: Search,
        kind: 'query',
        duration: 700,
        stream: [`available: ${amount}`, 'escrowed: 340 DINO']
      },
      {
        key: 'sign',
        title: 'Sign withdrawal',
        detail: 'Verifier-signed intent',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['prompting wallet…', 'signature ✓']
      },
      {
        key: 'bcast',
        title: 'Broadcast',
        detail: 'Robinhood Chain',
        Icon: Radio,
        kind: 'broadcast',
        duration: 1000,
        stream: [
          'mempool ← withdraw',
          'block 4,182,935 · seen',
          'block 4,182,937 · finalized'
        ]
      },
      {
        key: 'confirm',
        title: 'Confirm receipt',
        detail: 'Payout wallet ack',
        Icon: CheckCircle2,
        kind: 'broadcast',
        duration: 700,
        stream: ['wallet ack ✓', 'receipt: r_28x9…c410']
      }
    ]
  };
}

export function changeWalletFlow(): ProcessFlow {
  const addr =
    '0x' +
    Math.random().toString(16).slice(2, 10) +
    '…' +
    Math.random().toString(16).slice(2, 6);
  return {
    id: 'change-wallet',
    title: 'Rewire payout wallet',
    eyebrow: 'Connect → Verify ownership → Sign → Anchor',
    subtitle:
      'Point future payouts to a new address. Requires proof of ownership.',
    finalTitle: 'Payout wallet updated',
    finalDetail: `Future payouts route to ${addr}. Previous wallet stays visible in your audit trail.`,
    finalHash: addr,
    steps: [
      {
        key: 'detect',
        title: 'Detect new wallet',
        detail: 'Extension handshake',
        Icon: Wallet,
        kind: 'query',
        duration: 700,
        stream: ['provider ✓', `candidate: ${addr}`]
      },
      {
        key: 'own',
        title: 'Prove ownership',
        detail: 'SIWE challenge',
        Icon: PenTool,
        kind: 'sign',
        duration: 900,
        stream: ['nonce fetched', 'signing …', 'signature ✓']
      },
      {
        key: 'sign',
        title: 'Sign rewire intent',
        detail: 'Org-key confirmation',
        Icon: FileSignature,
        kind: 'sign',
        duration: 800,
        stream: ['org key primed', 'signature ✓']
      },
      {
        key: 'anchor',
        title: 'Anchor on chain',
        detail: 'Append to profile',
        Icon: Anchor,
        kind: 'anchor',
        duration: 1000,
        stream: ['mempool ← rewire', 'block 4,182,941 · finalized']
      }
    ]
  };
}

export function updateNotificationsFlow(count: number): ProcessFlow {
  return {
    id: 'update-notifs',
    title: 'Update notification routing',
    eyebrow: 'Diff → Sign → Push to edges',
    subtitle: `${count} channel${count === 1 ? '' : 's'} enabled. Applying globally.`,
    finalTitle: 'Routing live',
    finalDetail:
      'Edges refreshed in 220ms. Next event fires against the new set.',
    steps: [
      {
        key: 'diff',
        title: 'Diff preferences',
        detail: 'Compare old vs new',
        Icon: GitBranch,
        kind: 'match',
        duration: 700,
        stream: [`enabled: ${count}`, 'diff computed']
      },
      {
        key: 'sign',
        title: 'Sign settings',
        detail: 'User-signed record',
        Icon: PenTool,
        kind: 'sign',
        duration: 700,
        stream: ['signature ✓']
      },
      {
        key: 'push',
        title: 'Push to edges',
        detail: 'Global propagation',
        Icon: Radio,
        kind: 'broadcast',
        duration: 900,
        stream: ['edge-us-east ✓', 'edge-eu-west ✓', 'edge-ap-se ✓']
      }
    ]
  };
}

export function switchTierFlow(tier: string): ProcessFlow {
  return {
    id: 'switch-tier',
    title: `Switch role · ${tier}`,
    eyebrow: 'Check permissions → Sign → Anchor → Reload scope',
    subtitle: `Requesting elevation to ${tier}. All future actions run under the new scope.`,
    finalTitle: `${tier} scope active`,
    finalDetail: `You are now operating as ${tier}. Session token rotated.`,
    steps: [
      {
        key: 'perm',
        title: 'Check permissions',
        detail: 'Registry lookup',
        Icon: ShieldCheck,
        kind: 'query',
        duration: 700,
        stream: [`role: ${tier}`, 'permitted ✓']
      },
      {
        key: 'sign',
        title: 'Sign elevation',
        detail: 'User + org co-sign',
        Icon: PenTool,
        kind: 'sign',
        duration: 800,
        stream: ['user sig ✓', 'org sig ✓']
      },
      {
        key: 'anchor',
        title: 'Anchor scope',
        detail: 'Append to identity',
        Icon: Anchor,
        kind: 'anchor',
        duration: 800,
        stream: ['block 4,182,948 · finalized']
      },
      {
        key: 'reload',
        title: 'Rotate session',
        detail: 'New JWT · 24h',
        Icon: Link2,
        kind: 'broadcast',
        duration: 600,
        stream: ['token rotated ✓']
      }
    ]
  };
}

export function enable2faFlow(): ProcessFlow {
  return {
    id: 'enable-2fa',
    title: 'Enable 2FA',
    eyebrow: 'Generate secret → Bind device → Verify OTP → Backup codes',
    subtitle: 'Second-factor challenge required on every new device.',
    finalTitle: '2FA active',
    finalDetail:
      '8 recovery codes generated. Store them somewhere only you can reach.',
    steps: [
      {
        key: 'seed',
        title: 'Generate TOTP secret',
        detail: 'RFC 6238 · SHA-1 · 30s',
        Icon: KeyRound,
        kind: 'hash',
        duration: 800,
        stream: ['csprng → 160 bits', 'base32 encode ✓']
      },
      {
        key: 'bind',
        title: 'Bind authenticator',
        detail: 'Scan QR in app',
        Icon: ScanSearch,
        kind: 'query',
        duration: 900,
        stream: ['qr rendered', 'awaiting confirm …', '✓ bound']
      },
      {
        key: 'verify',
        title: 'Verify OTP',
        detail: 'Round-trip check',
        Icon: ShieldCheck,
        kind: 'sign',
        duration: 700,
        stream: ['code entered', 'HOTP ✓']
      },
      {
        key: 'backup',
        title: 'Emit recovery codes',
        detail: '8 × single-use',
        Icon: FileText,
        kind: 'file',
        duration: 700,
        stream: ['codes generated', 'delivered to secure viewer']
      }
    ]
  };
}

export function signOutFlow(): ProcessFlow {
  return {
    id: 'signout',
    title: 'Sign out of all devices',
    eyebrow: 'List sessions → Revoke → Broadcast → Clear local',
    subtitle: 'Every active session across every device will be terminated.',
    finalTitle: 'All sessions terminated',
    finalDetail:
      'You are signed out everywhere. Sign back in on this device to continue.',
    steps: [
      {
        key: 'list',
        title: 'Enumerate sessions',
        detail: 'Active JWTs · devices',
        Icon: Search,
        kind: 'query',
        duration: 700,
        stream: ['active: 4', 'devices: web, ios, cli, cli-ci']
      },
      {
        key: 'revoke',
        title: 'Revoke tokens',
        detail: 'Server-side denylist',
        Icon: Trash2,
        kind: 'file',
        duration: 800,
        stream: ['revoked × 4']
      },
      {
        key: 'push',
        title: 'Push denylist',
        detail: 'Edge propagation',
        Icon: Radio,
        kind: 'broadcast',
        duration: 800,
        stream: ['edge push ✓']
      },
      {
        key: 'clear',
        title: 'Clear local',
        detail: 'Wipe device secrets',
        Icon: CheckCircle2,
        kind: 'file',
        duration: 500,
        stream: ['localStorage cleared']
      }
    ]
  };
}
