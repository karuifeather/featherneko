#!/usr/bin/env bash
# Push the local build inputs to GitHub Actions secrets, so CI builds exactly what a local build does.
#
#   .env                          -> ENV_FILE                    (all @env values, verbatim)
#   credentials/release.keystore  -> ANDROID_KEYSTORE_BASE64     (release signing key)
#   credentials/signing.properties-> ANDROID_SIGNING_PROPERTIES  (key alias + passwords)
#
# Run after changing any of them: `yarn secrets:sync` (optionally pass owner/repo).
set -euo pipefail
cd "$(dirname "$0")/.."

REPO="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"

for f in .env credentials/release.keystore credentials/signing.properties; do
  [[ -f "$f" ]] || { echo "Missing $f — see README (Releases)." >&2; exit 1; }
done
grep -qE '^MAL_CLIENT_ID=.+' .env || { echo ".env has no MAL_CLIENT_ID" >&2; exit 1; }

gh secret set ENV_FILE -R "$REPO" < .env
base64 -w0 credentials/release.keystore | gh secret set ANDROID_KEYSTORE_BASE64 -R "$REPO"
gh secret set ANDROID_SIGNING_PROPERTIES -R "$REPO" < credentials/signing.properties

echo "Synced secrets to $REPO:"
gh secret list -R "$REPO"
