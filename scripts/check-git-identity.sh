#!/bin/sh
set -eu

expected_name='Project DINO'
expected_email='git@projectdino.invalid'
actual_name=$(git config --local user.name || true)
actual_email=$(git config --local user.email || true)

if [ "$actual_name" != "$expected_name" ] || [ "$actual_email" != "$expected_email" ]; then
  echo "Commit blocked: configure the repository-local Project DINO identity."
  echo "Run ./scripts/install-identity-guard.sh"
  exit 1
fi

if [ "${1:-}" != '--staged' ]; then
  exit 0
fi

staged_files=$(git diff --cached --name-only --diff-filter=ACMR)
if [ -z "$staged_files" ]; then
  exit 0
fi

private_filenames=$(
  printf '%s\n' "$staged_files" |
    grep -E '(^|/)\.env($|\.)|\.(pem|key|p12|pfx|keystore)$|(^|/)(credentials|secrets)(/|\.|$)' |
    grep -Ev '(^|/)\.env\.example$' || true
)
if [ -n "$private_filenames" ]; then
  echo 'Commit blocked: staged filenames may contain secrets or private environment data.'
  exit 1
fi

if git diff --cached --text --no-ext-diff --unified=0 -- . \
  ':(exclude)scripts/check-git-identity.sh' | \
  grep -E '/Users/|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|AKIA[0-9A-Z]{16}|gh[opusr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}' >/dev/null; then
  echo 'Commit blocked: staged content contains a personal path or secret-like value.'
  exit 1
fi
