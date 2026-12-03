# Shared by the hooks (sourced, not run). Checks run in $SNAPSHOT, a copy of
# exactly the tree being committed or pushed, with this checkout's node_modules
# linked in, so unstaged edits and untracked files in the working tree can
# neither fail nor pass a check.
repo=$(git rev-parse --show-toplevel)
cache_dir=$(cd "$repo" && git rev-parse --path-format=absolute --git-path hook-cache)
SNAPSHOT=""
own_lock=""

cleanup_snapshot() {
  if [ -n "$own_lock" ]; then
    rm -rf "$own_lock"
  elif [ -n "$SNAPSHOT" ]; then
    rm -rf "$SNAPSHOT"
  fi
}
trap cleanup_snapshot EXIT

link_node_modules() {
  [ -e "$SNAPSHOT/node_modules" ] || ln -s "$repo/node_modules" "$SNAPSHOT/node_modules"
}

temp_snapshot() {
  SNAPSHOT=$(mktemp -d "${TMPDIR:-/tmp}/game-club-hook.XXXXXX")
}

# A snapshot at a fixed path (.git/hook-cache/tree), so the TypeScript build
# info and the ESLint cache from the last commit stay valid and only changed
# files are checked again. Several sessions share this checkout: one holds the
# lock, and a commit that finds it taken uses a fresh temporary copy instead
# (slower, never wrong). A lock left by a dead process is taken over.
cached_snapshot() {
  mkdir -p "$cache_dir"
  lock="$cache_dir/lock"
  if ! mkdir "$lock" 2>/dev/null; then
    pid=$(cat "$lock/pid" 2>/dev/null || true)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      echo "hook: the check cache is in use by another commit; checking in a fresh copy"
      temp_snapshot
      return
    fi
    rm -rf "$lock"
    mkdir "$lock" 2>/dev/null || { temp_snapshot; return; }
  fi
  echo $$ >"$lock/pid"
  own_lock=$lock
  SNAPSHOT="$cache_dir/tree"
  mkdir -p "$SNAPSHOT"
  # Empty the copy but keep the caches beside the files.
  find "$SNAPSHOT" -mindepth 1 -maxdepth 1 ! -name node_modules ! -name tsconfig.tsbuildinfo -exec rm -rf {} +
}

# The staged files (the index git is about to commit).
snapshot_index() {
  cached_snapshot
  git checkout-index --all --prefix="$SNAPSHOT/"
  link_node_modules
}

# The files of one commit, for the browser suite's production build. Turbopack
# cannot resolve `next` through a node_modules symlink that points outside the
# project, so node_modules is cloned instead (copy-on-write on APFS, ~10 s, no
# extra disk); where cloning is unavailable it falls back to the symlink.
snapshot_commit() {
  temp_snapshot
  git archive "$1" | tar -x -C "$SNAPSHOT"
  cp -cR "$repo/node_modules" "$SNAPSHOT/node_modules" 2>/dev/null || {
    rm -rf "$SNAPSHOT/node_modules"
    link_node_modules
  }
}
