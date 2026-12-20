#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safe atomic backup script for Breadbox API persistence (.data/).
# Excludes secrets (auth-secret, .env) unless --include-auth-secret is explicitly passed.

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

DATA_DIR="${REPO_ROOT}/.data"
OUT_DIR="${REPO_ROOT}/.backups"
KEEP=14
INCLUDE_AUTH_SECRET=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: scripts/backup-data.sh [options]

Options:
  --data-dir <path>       Source data directory (default: <repo>/.data)
  --out-dir <path>        Destination backup directory (default: <repo>/.backups)
  --keep <n>              Number of most recent backups to retain (default: 14)
  --include-auth-secret   Include auth-secret inside the 0600 backup archive
  --dry-run               Validate inputs and print planned actions without writing
  -h, --help              Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --data-dir)
      [[ $# -ge 2 ]] || { echo "Error: --data-dir requires a value" >&2; exit 2; }
      DATA_DIR="$2"
      shift 2
      ;;
    --out-dir)
      [[ $# -ge 2 ]] || { echo "Error: --out-dir requires a value" >&2; exit 2; }
      OUT_DIR="$2"
      shift 2
      ;;
    --keep)
      [[ $# -ge 2 ]] || { echo "Error: --keep requires a value" >&2; exit 2; }
      KEEP="$2"
      shift 2
      ;;
    --include-auth-secret)
      INCLUDE_AUTH_SECRET=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! [[ "$KEEP" =~ ^[0-9]+$ ]] || [[ "$KEEP" -lt 1 ]]; then
  echo "Error: --keep must be a positive integer (got: $KEEP)" >&2
  exit 2
fi

if [[ ! -d "$DATA_DIR" ]]; then
  echo "Error: data directory does not exist: $DATA_DIR" >&2
  exit 1
fi

DATA_DIR="$(cd "$DATA_DIR" && pwd)"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE_NAME="breadbox-backup-${TIMESTAMP}.tar.gz"
ARCHIVE_PATH="${OUT_DIR}/${ARCHIVE_NAME}"
CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"

FILES_TO_BACKUP=()
for name in store.json breadbox.sqlite offers-snapshot.json; do
  if [[ -f "${DATA_DIR}/${name}" ]]; then
    FILES_TO_BACKUP+=("$name")
  fi
done
if [[ "$INCLUDE_AUTH_SECRET" -eq 1 && -f "${DATA_DIR}/auth-secret" ]]; then
  FILES_TO_BACKUP+=("auth-secret")
fi

if [[ "${#FILES_TO_BACKUP[@]}" -eq 0 ]]; then
  echo "Error: no persistence files found in $DATA_DIR" >&2
  exit 1
fi

validate_json() {
  local file="$1"
  if command -v node >/dev/null 2>&1; then
    node -e "JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8'))" "$file"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import json, sys; json.load(open(sys.argv[1], 'r', encoding='utf-8'))" "$file"
  fi
}

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] data_dir=${DATA_DIR}"
  echo "[dry-run] out_dir=${OUT_DIR}"
  echo "[dry-run] archive=${ARCHIVE_PATH}"
  echo "[dry-run] files=${FILES_TO_BACKUP[*]}"
  echo "[dry-run] keep=${KEEP}"
  exit 0
fi

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
ARCHIVE_PATH="${OUT_DIR}/${ARCHIVE_NAME}"
TMP_ARCHIVE="${ARCHIVE_PATH}.tmp.$$"
CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"
TMP_CHECKSUM="${CHECKSUM_PATH}.tmp.$$"
STAGE_DIR="$(mktemp -d "${OUT_DIR}/.stage.XXXXXX")"

cleanup() {
  if [[ -n "${STAGE_DIR:-}" && -d "$STAGE_DIR" ]]; then
    rm -rf "$STAGE_DIR"
  fi
  rm -f "${TMP_ARCHIVE:-}" "${TMP_CHECKSUM:-}"
}
trap cleanup EXIT

for name in "${FILES_TO_BACKUP[@]}"; do
  src="${DATA_DIR}/${name}"
  dst="${STAGE_DIR}/${name}"
  if [[ "$name" == "breadbox.sqlite" ]]; then
    if command -v sqlite3 >/dev/null 2>&1; then
      sqlite3 "$src" ".backup '${dst}'"
      check="$(sqlite3 "$dst" "PRAGMA integrity_check;")"
      if [[ "$check" != "ok" ]]; then
        echo "Error: SQLite integrity check failed for ${src}: ${check}" >&2
        exit 1
      fi
    else
      cp -p "$src" "$dst"
    fi
  else
    cp -p "$src" "$dst"
  fi
  chmod 600 "$dst"
  if [[ "$name" == *.json ]]; then
    if ! validate_json "$dst"; then
      echo "Error: JSON validation failed for ${src}" >&2
      exit 1
    fi
  fi
done

tar -czf "$TMP_ARCHIVE" -C "$STAGE_DIR" "${FILES_TO_BACKUP[@]}"
chmod 600 "$TMP_ARCHIVE"
mv "$TMP_ARCHIVE" "$ARCHIVE_PATH"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && sha256sum "$ARCHIVE_NAME") > "$TMP_CHECKSUM"
  chmod 600 "$TMP_CHECKSUM"
  mv "$TMP_CHECKSUM" "$CHECKSUM_PATH"
elif command -v shasum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && shasum -a 256 "$ARCHIVE_NAME") > "$TMP_CHECKSUM"
  chmod 600 "$TMP_CHECKSUM"
  mv "$TMP_CHECKSUM" "$CHECKSUM_PATH"
fi

# Rotate old backups safely (only files matching breadbox-backup-*.tar.gz).
mapfile -t EXISTING < <(find "$OUT_DIR" -maxdepth 1 -type f -name 'breadbox-backup-*.tar.gz' -printf '%f\n' | sort)
TOTAL="${#EXISTING[@]}"
if [[ "$TOTAL" -gt "$KEEP" ]]; then
  REMOVE_COUNT=$((TOTAL - KEEP))
  for ((i = 0; i < REMOVE_COUNT; i++)); do
    old_file="${OUT_DIR}/${EXISTING[$i]}"
    rm -f "$old_file" "${old_file}.sha256"
  done
fi

echo "Backup created: ${ARCHIVE_PATH} (${FILES_TO_BACKUP[*]})"
