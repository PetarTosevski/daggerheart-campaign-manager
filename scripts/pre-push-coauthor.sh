#!/usr/bin/env sh
# pre-push guard: refuses a push while the checked-out branch has an unpushed commit whose message carries a Co-Authored-By
# trailer (Vercel Hobby blocks those deploys; CLAUDE.md "Project rules"). $1 is the remote's name.
remote="${1:-origin}"
found=$(git log HEAD --not --remotes="$remote" --format='%h %s' -i --grep='^co-authored-by:')
if [ -n "$found" ]; then
  echo >&2 "pre-push: these unpushed commits have a Co-Authored-By trailer; reword them before pushing:"
  echo >&2 "$found"
  exit 1
fi
exit 0
