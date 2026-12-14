#!/bin/sh
# The only way an agent run starts (Paperclip adoption condition 2).
# Paperclip's "process" adapter calls this script; it runs the agent's work in a
# fresh, locked-down container: no network, read-only root, no capabilities,
# memory and pid limits, and only an allowlisted environment.
#
# Emergency stop, three ways, all with a 10-second grace period:
#  1. Paperclip cancels the run (Town e-stop, budget stop, timeout): SIGTERM here.
#  2. The out-of-band stop file exists (works even when the Town API and
#     Paperclip are down): the run refuses to start, or is stopped within ~1s.
#  3. Killing this script's parent: the TERM trap still stops the container.
set -u
STOP_FILE="${ROWJOW_STOP_FILE:-/opt/rowjow/.rowjow-stop}"
IMAGE="${ROWJOW_SANDBOX_IMAGE:-alpine:3.22}"
NAME="agent-run-${PAPERCLIP_RUN_ID:?PAPERCLIP_RUN_ID is required}"

if [ -e "$STOP_FILE" ]; then
  echo "launcher: emergency stop file present, refusing to start run $PAPERCLIP_RUN_ID" >&2
  exit 75
fi

stop_container() {
  echo "launcher: stop requested, giving the sandbox 10s to save state"
  docker stop -t 10 "$NAME" >/dev/null 2>&1
  docker logs "$NAME" 2>&1 | tail -n 50
  docker rm -f "$NAME" >/dev/null 2>&1
  exit 143
}
trap stop_container TERM INT HUP

# Phase 5 replaces the placeholder command with the LangGraph agent runner.
docker run -d --name "$NAME" --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 512m --pids-limit 128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  -e RUN_ID="$PAPERCLIP_RUN_ID" \
  "$IMAGE" sh -c "${ROWJOW_SANDBOX_TEST_CMD:-echo 'sandbox: run $PAPERCLIP_RUN_ID has no agent runner yet (Phase 5)'}" >/dev/null || exit 1

# Poll so the TERM trap runs promptly and the stop file is noticed.
while [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" = "true" ]; do
  if [ -e "$STOP_FILE" ]; then
    echo "launcher: emergency stop file appeared"
    stop_container
  fi
  sleep 1
done
docker logs "$NAME" 2>&1
CODE=$(docker inspect -f '{{.State.ExitCode}}' "$NAME" 2>/dev/null || echo 1)
docker rm -f "$NAME" >/dev/null 2>&1
exit "$CODE"
