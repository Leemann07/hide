#!/usr/bin/env bash
# T7 Auto-GC Guardrail Hook for Hide mission completion.
#
# Safety contract:
# - Defaults to --dry-run (prints exact candidates, deletes NOTHING).
# - Pass --apply to execute cleanup of reproducible caches and prunable worktrees.
# - NEVER deletes a git worktree with uncommitted changes (`git status --porcelain`).
# - Only touches allowlisted cache paths inside the target repo and ~/.hide/cache.
#
# Usage:
#   bash scripts/custom-agents/t7-auto-gc.sh                    # dry-run
#   bash scripts/custom-agents/t7-auto-gc.sh --apply            # prune safe caches
#   bash scripts/custom-agents/t7-auto-gc.sh --apply --days 3   # expire caches older than 3d

set -euo pipefail

APPLY=0
MAX_AGE_DAYS=7
WARN_FREE_GIB=80
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T7_MOUNT="/Volumes/T7"

while (( $# > 0 )); do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --dry-run) APPLY=0; shift ;;
    --days) MAX_AGE_DAYS="${2:?missing value for --days}"; shift 2 ;;
    --warn-free-gib) WARN_FREE_GIB="${2:?missing value for --warn-free-gib}"; shift 2 ;;
    --repo) REPO_ROOT="${2:?missing value for --repo}"; shift 2 ;;
    *)
      printf 'Unknown option: %s\n' "$1" >&2
      exit 2
      ;;
  esac
done

mode_label="DRY-RUN"
if (( APPLY == 1 )); then
  mode_label="APPLY"
fi

printf '[SSOT] T7 Auto-GC (%s) repo=%s max_age=%sd\n' "$mode_label" "$REPO_ROOT" "$MAX_AGE_DAYS"

# 1. Measure T7 free space (macOS df -g reports GiB integers)
if [[ -d "$T7_MOUNT" ]]; then
  avail_gib="$(df -g "$T7_MOUNT" | awk 'NR==2 {print $4}')"
  used_pct="$(df -g "$T7_MOUNT" | awk 'NR==2 {print $5}')"
  printf '[DECISION] %s free=%sGiB capacity=%s (warn_threshold=%sGiB)\n' "$T7_MOUNT" "$avail_gib" "$used_pct" "$WARN_FREE_GIB"
  if [[ "$avail_gib" =~ ^[0-9]+$ ]] && (( avail_gib < WARN_FREE_GIB )); then
    printf 'warning: T7 free space (%sGiB) is below %sGiB threshold\n' "$avail_gib" "$WARN_FREE_GIB"
  fi
else
  printf 'T7 volume %s not mounted; skipping volume capacity check.\n' "$T7_MOUNT"
fi

# 2. Prunable git worktrees (only stale administrative metadata; never touches dirty active worktrees)
if git -C "$REPO_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  printf -- '--- Git worktrees ---\n'
  while IFS= read -r wt_path; do
    [[ -z "$wt_path" ]] && continue
    if [[ -d "$wt_path" ]]; then
      dirty="$(git -C "$wt_path" status --porcelain 2>/dev/null | head -n 1 || true)"
      if [[ -n "$dirty" ]]; then
        printf '  [KEEP:DIRTY] %s\n' "$wt_path"
      else
        printf '  [CLEAN]      %s\n' "$wt_path"
      fi
    else
      printf '  [PRUNABLE]   %s (missing on disk)\n' "$wt_path"
    fi
  done < <(git -C "$REPO_ROOT" worktree list --porcelain | awk '/^worktree / {print substr($0, 10)}')

  if (( APPLY == 1 )); then
    git -C "$REPO_ROOT" worktree prune --verbose
  else
    git -C "$REPO_ROOT" worktree prune --dry-run --verbose || true
  fi
fi

# 3. Allowlisted reproducible temporary caches inside repo
CACHE_CANDIDATES=(
  "$REPO_ROOT/web/node_modules/.vite"
  "$REPO_ROOT/web/node_modules/.vitest"
  "$REPO_ROOT/desktop/node_modules/.vitest"
  "$REPO_ROOT/target/tmp"
  "$REPO_ROOT/target/relay-tools-build"
)

printf -- '--- Reproducible build/test caches ---\n'
reclaimed_count=0
for candidate in "${CACHE_CANDIDATES[@]}"; do
  if [[ -e "$candidate" ]]; then
    size_str="$(du -sh "$candidate" 2>/dev/null | awk '{print $1}')"
    reclaimed_count=$((reclaimed_count + 1))
    if (( APPLY == 1 )); then
      rm -rf -- "$candidate"
      printf '  [REMOVED %s] %s\n' "$size_str" "$candidate"
    else
      printf '  [WOULD REMOVE %s] %s\n' "$size_str" "$candidate"
    fi
  fi
done

if (( reclaimed_count == 0 )); then
  printf '  No stale repo cache directories found.\n'
fi

# 4. Expired Hide cache files older than MAX_AGE_DAYS under ~/.hide/cache
HIDE_CACHE="$HOME/.hide/cache"
if [[ -d "$HIDE_CACHE" ]]; then
  printf -- '--- Expired ~/.hide/cache entries (>%sd) ---\n' "$MAX_AGE_DAYS"
  expired_count=0
  while IFS= read -r old_file; do
    [[ -z "$old_file" ]] && continue
    expired_count=$((expired_count + 1))
    if (( APPLY == 1 )); then
      rm -f -- "$old_file"
      printf '  [REMOVED] %s\n' "$old_file"
    else
      printf '  [WOULD REMOVE] %s\n' "$old_file"
    fi
  done < <(find "$HIDE_CACHE" -type f -mtime "+$MAX_AGE_DAYS" 2>/dev/null)
  if (( expired_count == 0 )); then
    printf '  No expired ~/.hide/cache files older than %s days.\n' "$MAX_AGE_DAYS"
  fi
fi

printf '[DECISION] T7 Auto-GC (%s) finished.\n' "$mode_label"
