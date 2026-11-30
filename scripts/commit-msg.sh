#!/usr/bin/env sh
# commit-msg hook: strips every Co-Authored-By trailer from the message. Commits in this repo are petar's alone;
# Vercel Hobby refuses to deploy a commit with a co-author outside the account (CLAUDE.md "Project rules").
msg_file="$1"
[ -f "$msg_file" ] || exit 0
if grep -qi '^co-authored-by:' "$msg_file"; then
  tmp="$msg_file.tmp.$$"
  grep -vi '^co-authored-by:' "$msg_file" > "$tmp" || true
  # Drop the trailing blank lines the removed trailer leaves behind.
  awk '{ lines[NR] = $0 } END { n = NR; while (n > 0 && lines[n] ~ /^[[:space:]]*$/) n--; for (i = 1; i <= n; i++) print lines[i] }' "$tmp" > "$msg_file"
  rm -f "$tmp"
  echo >&2 "commit-msg: removed a Co-Authored-By trailer (no co-authors in this repo)"
fi
exit 0
