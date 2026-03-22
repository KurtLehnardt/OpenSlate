#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOGS_DIR="$SCRIPT_DIR/logs"
ENV_FILE="$SCRIPT_DIR/.env.test"
FLOW=""

# Parse arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    --flow)
      FLOW="$2"
      shift 2
      ;;
    --env)
      ENV_FILE="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--flow <flow_file>] [--env <env_file>]"
      echo ""
      echo "Options:"
      echo "  --flow   Run a single flow file (relative to flows/). Default: full journey"
      echo "  --env    Path to env file. Default: .env.test"
      echo ""
      echo "Examples:"
      echo "  $0                                    # Run full journey"
      echo "  $0 --flow 01_tab_navigation.yaml      # Run single flow"
      echo "  $0 --flow shared/login.yaml            # Run subflow directly"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

# Check maestro is installed
if ! command -v maestro &> /dev/null; then
  echo "ERROR: Maestro CLI not found. Install it with:"
  echo "  curl -Ls 'https://get.maestro.mobile.dev' | bash"
  exit 1
fi

# Load environment variables
if [[ -f "$ENV_FILE" ]]; then
  echo "Loading env from $ENV_FILE"
  set -a
  source "$ENV_FILE"
  set +a
else
  echo "WARNING: $ENV_FILE not found."
  if [[ -z "${TEST_EMAIL:-}" ]] || [[ -z "${TEST_PASSWORD:-}" ]]; then
    echo "ERROR: TEST_EMAIL and TEST_PASSWORD must be set via env file or environment variables."
    echo "Copy .env.test.example to .env.test and fill in credentials."
    exit 1
  fi
fi

# Ensure logs directory exists
mkdir -p "$LOGS_DIR"

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
LOG_FILE="$LOGS_DIR/run_${TIMESTAMP}.log"

# Determine which flow to run
if [[ -n "$FLOW" ]]; then
  FLOW_PATH="$SCRIPT_DIR/flows/$FLOW"
  if [[ ! -f "$FLOW_PATH" ]]; then
    echo "ERROR: Flow file not found: $FLOW_PATH"
    exit 1
  fi
  echo "Running single flow: $FLOW"
else
  FLOW_PATH="$SCRIPT_DIR/flows/00_full_journey.yaml"
  echo "Running full journey"
fi

echo "Log file: $LOG_FILE"
echo "---"

# Run maestro test
maestro test \
  -e TEST_EMAIL="${TEST_EMAIL}" \
  -e TEST_PASSWORD="${TEST_PASSWORD}" \
  "$FLOW_PATH" 2>&1 | tee "$LOG_FILE"

EXIT_CODE=${PIPESTATUS[0]}

echo ""
echo "=== Test Summary ==="
if [[ $EXIT_CODE -eq 0 ]]; then
  echo "RESULT: PASSED"
else
  echo "RESULT: FAILED (exit code: $EXIT_CODE)"
fi
echo "Log saved to: $LOG_FILE"

exit $EXIT_CODE
