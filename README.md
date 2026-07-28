# PROJECT DINO

PROJECT DINO is a non-custodial interface for Robinhood Chain Stock Tokens.
It connects a user's self-custody wallet, reads Robinhood's official token
feed, identifies explicitly approved Stock Token/USDG markets, and prepares
bounded transactions for an existing DEX router.

The application never receives private keys, signs transactions, relays
transactions, or takes custody of customer assets. The user's wallet remains
the only signer and broadcaster.

PROJECT DINO is not affiliated with or endorsed by Robinhood Markets, Inc.
Directory inclusion does not imply economic eligibility, liquidity, legal
availability, or an endorsement.

## Current status

The repository contains a mainnet-capable technical beta. When the owner
explicitly enables the live Track B release and configures an approved RPC,
the application can prepare Stock Token/USDG swaps for the user's wallet to
review, sign, and broadcast.

This is not an unrestricted public-launch claim. User identity, jurisdiction,
sanctions, and legal eligibility are not determined by the current market
availability check. Durable economic-session storage, production observation
and alert infrastructure, a second independent RPC provider, and final legal
review remain release work.

Do not use real wallets or funds for local development.

This public repository is a source snapshot with intentionally squashed
history. It does not contain production credentials, deployment configuration,
private operational records, or customer data.

## Included product surfaces

The current snapshot includes:

- the Stock Token directory, asset details, portfolio reads, trade planning,
  transaction receipts, and continuous asset-status checks;
- DINO Intelligence, an evidence-backed research interface that distinguishes
  a Stock Token from its underlying public company;
- verified Stock Token market analytics built from approved onchain pools and
  bounded dual-provider observations;
- a live comparison dashboard for reviewing approved assets side by side;
- a permissioned-pool verification and transaction-planning interface; and
- complete English and Simplified Chinese product experiences, with English as
  the default.

Provider credentials, production RPC origins, deployment controls, private
runbooks, internal QA artifacts, and customer information are intentionally
excluded. Optional server-side integrations remain disabled unless an operator
supplies the required private environment configuration.

## Local development

Requirements:

- Node.js 22 or newer
- pnpm 8.15.9

Install and start the API and web application:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Run the standard verification gate:

```sh
pnpm verify
```

Browser tests require Playwright browsers:

```sh
pnpm exec playwright install
pnpm test:e2e
```

## Commit identity guard

This repository intentionally uses the neutral commit identity `Project DINO
<git@projectdino.invalid>`. Install the repository-local guard after cloning:

```sh
./scripts/install-identity-guard.sh
```

The guard rejects commits made with another identity and blocks common secret,
private-key, personal-path, and private-environment filenames.

## Security

Do not open a public issue for a suspected vulnerability. Follow the private
reporting guidance in [SECURITY.md](SECURITY.md).

## License

All rights reserved. See [LICENSE](LICENSE).
