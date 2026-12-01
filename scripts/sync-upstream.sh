#!/usr/bin/env bash
set -euo pipefail

# Read-only / candidate-branch helper for syncing volcano-1025/CFSM-Theme-LuminaPlus.
# Never rewrites or merges into `main` directly.

UPSTREAM_REMOTE="${UPSTREAM_REMOTE:-upstream}"
UPSTREAM_BRANCH="${UPSTREAM_BRANCH:-main}"
UPSTREAM_URL="${UPSTREAM_URL:-https://github.com/volcano-1025/CFSM-Theme-LuminaPlus.git}"
DRY_RUN=1
CANDIDATE_BRANCH=""

usage() {
  cat <<'EOF'
Usage: scripts/sync-upstream.sh [--dry-run] [--create-candidate <branch>]

Options:
  --dry-run                    Fetch upstream/main (if reachable) and preview diff + merge conflicts
                               in memory without modifying HEAD, index, or working tree (default).
  --create-candidate <branch>  Create an isolated candidate branch from HEAD and merge upstream/main
                               there (refuses `main` or `dist*`).
  -h, --help                   Show this help message.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --create-candidate)
      [[ $# -ge 2 ]] || { echo "Error: --create-candidate requires a branch name" >&2; exit 1; }
      DRY_RUN=0
      CANDIDATE_BRANCH="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "${REPO_ROOT}"

CURRENT_HEAD="$(git rev-parse HEAD)"
CURRENT_REF="$(git symbolic-ref --quiet --short HEAD || echo "detached")"
TARGET_REF="${UPSTREAM_REMOTE}/${UPSTREAM_BRANCH}"

if git remote get-url "${UPSTREAM_REMOTE}" >/dev/null 2>&1; then
  if git fetch --no-tags "${UPSTREAM_REMOTE}" "${UPSTREAM_BRANCH}" 2>/dev/null; then
    echo "[sync-upstream] Fetched latest ${TARGET_REF} ($(git rev-parse --short "${TARGET_REF}"))."
  elif git rev-parse --verify --quiet "${TARGET_REF}" >/dev/null; then
    echo "[sync-upstream] Network fetch skipped/unavailable; using cached ${TARGET_REF} ($(git rev-parse --short "${TARGET_REF}"))."
  else
    echo "[sync-upstream] Error: unable to fetch ${TARGET_REF} and no local ref exists." >&2
    exit 1
  fi
elif git rev-parse --verify --quiet "${TARGET_REF}" >/dev/null; then
  echo "[sync-upstream] Using existing ref ${TARGET_REF} ($(git rev-parse --short "${TARGET_REF}"))."
else
  # Offline / cloned verification fallback: try fetching directly into a temporary ref, else compare against merge-base/HEAD.
  if git fetch --no-tags "${UPSTREAM_URL}" "${UPSTREAM_BRANCH}:refs/remotes/${UPSTREAM_REMOTE}/${UPSTREAM_BRANCH}" 2>/dev/null; then
    echo "[sync-upstream] Fetched ${TARGET_REF} from ${UPSTREAM_URL}."
  else
    echo "[sync-upstream] Notice: remote '${UPSTREAM_REMOTE}' not configured and network unavailable; falling back to HEAD (${CURRENT_HEAD::7}) self-check."
    TARGET_REF="HEAD"
  fi
fi

BASE_SHA="$(git merge-base HEAD "${TARGET_REF}")"
UPSTREAM_SHA="$(git rev-parse "${TARGET_REF}")"

echo "=== Upstream Sync Report ==="
echo "Current ref   : ${CURRENT_REF} (${CURRENT_HEAD::7})"
echo "Upstream ref  : ${TARGET_REF} (${UPSTREAM_SHA::7})"
echo "Merge base    : ${BASE_SHA::7}"

AHEAD_COUNT="$(git rev-list --count "${TARGET_REF}..HEAD")"
BEHIND_COUNT="$(git rev-list --count "HEAD..${TARGET_REF}")"
echo "Divergence    : ahead ${AHEAD_COUNT} commit(s), behind ${BEHIND_COUNT} commit(s)"

echo ""
echo "--- Fork Customizations Outside src/extensions/family-path/ (vs merge-base) ---"
git diff --stat "${BASE_SHA}..HEAD" -- . ':!src/extensions/family-path' || true

echo ""
echo "--- Upstream Incoming Changes (${BASE_SHA::7}..${UPSTREAM_SHA::7}) ---"
if [[ "${BEHIND_COUNT}" -eq 0 ]]; then
  echo "Already up to date with ${TARGET_REF}."
else
  git log --oneline "${BASE_SHA}..${TARGET_REF}"
  git diff --stat "${BASE_SHA}..${TARGET_REF}"
fi

echo ""
echo "--- In-Memory Merge Conflict Check ---"
if MERGE_OUT="$(git merge-tree --write-tree HEAD "${TARGET_REF}" 2>&1)"; then
  TREE_OID="$(printf '%s\n' "${MERGE_OUT}" | head -n1)"
  echo "OK: Clean merge predicted (tree ${TREE_OID::12}, 0 conflicts)."
else
  echo "WARNING: Potential merge conflicts detected between HEAD and ${TARGET_REF}:"
  printf '%s\n' "${MERGE_OUT}"
  if [[ "${DRY_RUN}" -eq 0 ]]; then
    exit 2
  fi
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo ""
  echo "[sync-upstream] Dry-run complete. Working tree and '${CURRENT_REF}' were not modified."
  exit 0
fi

case "${CANDIDATE_BRANCH}" in
  main|master|dist|dist-*|preview)
    echo "Error: refusing to write directly to protected branch '${CANDIDATE_BRANCH}'." >&2
    exit 1
    ;;
esac

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Error: working tree must be clean before creating '${CANDIDATE_BRANCH}'." >&2
  exit 1
fi

git checkout -b "${CANDIDATE_BRANCH}"
git merge --no-ff "${TARGET_REF}" -m "chore: sync upstream ${UPSTREAM_SHA::7} into ${CANDIDATE_BRANCH}"
echo "[sync-upstream] Created candidate branch '${CANDIDATE_BRANCH}'. Run verification before merging."
