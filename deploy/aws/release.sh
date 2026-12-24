#!/usr/bin/env bash
# Releases a commit that is already on GitHub. Run from your own computer:
#   AWS_PROFILE=krikbuzz deploy/aws/release.sh [commit]
set -euo pipefail
commit=$(git rev-parse "${1:-HEAD}")
if ! git branch --remotes --contains "$commit" | grep -q origin/main; then
  echo "Push $commit to main first. The server downloads it from GitHub." >&2
  exit 1
fi

server=$(aws cloudformation describe-stacks --stack-name krikbuzz-live \
  --query "Stacks[0].Outputs[?OutputKey=='ServerId'].OutputValue" --output text)
steps=$(printf '["%s","%s"]' \
  "set -e; cd /opt/krikbuzz; git fetch --quiet origin; git checkout --quiet --detach $commit" \
  "bash /opt/krikbuzz/deploy/aws/install-release.sh ${commit:0:12}")
id=$(aws ssm send-command --instance-ids "$server" --document-name AWS-RunShellScript \
  --comment "Release ${commit:0:12}" --timeout-seconds 600 --parameters "commands=$steps" \
  --query Command.CommandId --output text)

echo "Releasing ${commit:0:12} to $server"
while true; do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$server" \
    --query Status --output text 2> /dev/null || echo Pending)
  case $status in Pending | InProgress | Delayed) printf . ;; *) break ;; esac
done
printf '\n%s\n' "$status"
aws ssm get-command-invocation --command-id "$id" --instance-id "$server" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text | tail -40
[ "$status" = Success ]
