#!/usr/bin/env bash
# Saves one of the server's settings, encrypted, in AWS Parameter Store. Asks for the value without
# showing it, so it never ends up on the screen, in a file or in the shell's history.
#   AWS_PROFILE=krikbuzz AWS_REGION=ap-southeast-2 deploy/aws/set-secret.sh GEMINI_API_KEY
# The server picks it up at the next release.
set -euo pipefail
name=${1:?Usage: set-secret.sh <NAME>}
[[ $name =~ ^[A-Z_]+$ ]] || { echo "Use capital letters and underscores only." >&2; exit 1; }

read -rsp "Paste the value of $name, then press Enter (nothing will show): " value
echo
value=$(printf %s "$value" | tr -d '[:space:]')
[[ $value =~ ^[A-Za-z0-9._-]+$ ]] || { echo "That is empty or has unexpected characters. Nothing was saved." >&2; exit 1; }

# Through a pipe, because other programs on this computer can see a command's arguments.
printf %s "$value" | aws ssm put-parameter --name "/krikbuzz/$name" --type SecureString --overwrite \
  --value file:///dev/stdin --query Version --output text > /dev/null
echo "Saved $name (${#value} characters)."
