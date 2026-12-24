#!/usr/bin/env bash
# Blocks a commit that contains an env file or something shaped like a credential.
set -euo pipefail

files=$(git diff --cached --name-only --diff-filter=ACMR)
[ -z "$files" ] && exit 0

if grep -E '(^|/)\.env($|\.)' <<<"$files" | grep -v '\.env\.example$'; then
  echo "Refusing to commit an env file." >&2
  exit 1
fi

pattern='AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|sk-ant-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
if git diff --cached -U0 -- . ':!scripts/check-secrets.sh' | grep -E '^\+' | grep -nE "$pattern"; then
  echo "Refusing to commit something that looks like a secret." >&2
  exit 1
fi
