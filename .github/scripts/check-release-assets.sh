#!/usr/bin/env bash
# Fails when a platform's update manifest, or a file a manifest points to, is
# missing from the draft release. The release then stays a draft instead of
# going out without that platform's updates.
set -euo pipefail

: "${TAG:?TAG is required}"
assets=$(gh release view "$TAG" --json assets --jq '.assets[].name')
dir=$(mktemp -d)
missing=0

for manifest in latest-mac.yml latest.yml latest-linux.yml; do
  if ! grep -qx "$manifest" <<< "$assets"; then
    echo "missing $manifest"
    missing=1
    continue
  fi
  gh release download "$TAG" --pattern "$manifest" --dir "$dir" --clobber
  # Every "url:" and "path:" entry names a file the updater downloads.
  for file in $(grep -E '^\s*(- )?(url|path):' "$dir/$manifest" | sed -E 's/.*(url|path): *//'); do
    if ! grep -qx "$file" <<< "$assets"; then
      echo "$manifest points to $file, which was not uploaded"
      missing=1
    fi
  done
  echo "$manifest: $(grep -m1 '^version:' "$dir/$manifest")"
done

test "$missing" -eq 0
