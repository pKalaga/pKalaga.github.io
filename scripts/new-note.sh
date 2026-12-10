#!/usr/bin/env bash
# Helper to scaffold a new engineering learning note and register it in notes/index.json
# Usage: ./scripts/new-note.sh "My Note Title" "tag1,tag2" "One-sentence summary"
set -euo pipefail

TITLE="${1:-}"
TAGS_CSV="${2:-Architecture,Engineering}"
SUMMARY="${3:-Engineering note and practical takeaways.}"

if [ -z "$TITLE" ]; then
  echo "Usage: $0 \"Note Title\" [\"Tag1,Tag2\"] [\"Short summary\"]" >&2
  exit 1
fi

SLUG=$(echo "$TITLE" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g')
TODAY=$(date +%Y-%m-%d)
POST_PATH="notes/posts/${SLUG}.md"

if [ -f "$POST_PATH" ]; then
  echo "Error: $POST_PATH already exists." >&2
  exit 1
fi

cat <<EOF > "$POST_PATH"
# ${TITLE}

${SUMMARY}

## Context

Write the problem or concept you explored here.

## Key Takeaways

- Point 1
- Point 2

## Example

\`\`\`ts
// Add a short, concrete snippet
\`\`\`
EOF

python3 - "$SLUG" "$TITLE" "$TODAY" "$TAGS_CSV" "$SUMMARY" <<'PYEOF'
import json, sys
from pathlib import Path

slug, title, today, tags_csv, summary = sys.argv[1:6]
tags = [t.strip() for t in tags_csv.split(",") if t.strip()]
index_path = Path("notes/index.json")
entries = json.loads(index_path.read_text()) if index_path.exists() else []
entries.insert(0, {
    "slug": slug,
    "title": title,
    "date": today,
    "readingTime": "3 min read",
    "tags": tags,
    "summary": summary,
})
index_path.write_text(json.dumps(entries, indent=2) + "\n")
PYEOF

echo "Created $POST_PATH and registered it in notes/index.json"
echo "Next: edit $POST_PATH, then git add . && git commit -m \"note: $TITLE\" && git push"
