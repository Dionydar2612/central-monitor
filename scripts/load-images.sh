#!/usr/bin/env bash
# =====================================================================
# load-images.sh - โหลด image ที่ build จากเครื่องอื่น (scripts/build-images.bat) แล้วรันบนเครื่อง central
# ---------------------------------------------------------------------
#   bash scripts/load-images.sh /mnt/c/Users/<ชื่อ>/Downloads/cm-images-20261209-1600.tar
#   1) สำรอง image ที่ใช้อยู่ -> data/state/image-backup/<เวลา>.tar (ย้อนกลับ: bash scripts/load-images.sh <ไฟล์สำรอง>)
#   2) docker load
#   3) docker compose up -d --no-build (ไม่ build ทับ) เฉพาะ service ที่มี image อยู่ในไฟล์
#   หมายเหตุ: หลังจากนี้อย่ารัน cm-update / cm-update --rebuild (จะ build ทับ image ที่โหลดมา)
# =====================================================================
set -euo pipefail
TAR="${1:-}"
[ -n "$TAR" ] && [ -f "$TAR" ] || { echo "ใช้: bash scripts/load-images.sh <ไฟล์ cm-images-*.tar>"; exit 1; }
cd "$(dirname "$0")/.."
ROOT="$PWD"
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"

declare -A SVC=( ["central-monitor-central-api:latest"]="central-api" ["central-monitor-puller:local"]="central-puller"
                 ["central-deploy-manager:local"]="deploy-backend" )
mapfile -t IMGS < <(tar -xOf "$TAR" manifest.json | python3 -c 'import json,sys; [print(t) for m in json.load(sys.stdin) for t in (m.get("RepoTags") or [])]')
[ "${#IMGS[@]}" -gt 0 ] || { echo "ไม่พบ image ในไฟล์ $TAR"; exit 1; }
echo "image ในไฟล์: ${IMGS[*]}"

mkdir -p "$ROOT/data/state/image-backup"
BK="$ROOT/data/state/image-backup/before-$(date +%Y%m%d-%H%M%S).tar"
OLD=(); for i in "${IMGS[@]}"; do $DOCKER image inspect "$i" >/dev/null 2>&1 && OLD+=("$i"); done
if [ "${#OLD[@]}" -gt 0 ]; then
  echo "1/3 สำรอง image เดิม -> $BK"
  $DOCKER save -o "$BK" "${OLD[@]}"
else
  echo "1/3 ไม่มี image เดิมให้สำรอง"
fi

echo "2/3 โหลด image"
$DOCKER load -i "$TAR"

RUN=(); PROF=()
for i in "${IMGS[@]}"; do
  s="${SVC[$i]:-}"; [ -n "$s" ] && RUN+=("$s")
  [ "$s" = "deploy-backend" ] && PROF=(--profile deploy-manager)
done
echo "3/3 รัน ${RUN[*]} (ไม่ build)"
( cd docker && $DOCKER compose "${PROF[@]}" up -d --no-build "${RUN[@]}" )
$DOCKER ps --format 'table {{.Names}}\t{{.Status}}' | grep -E "NAMES|$(IFS='|'; echo "${RUN[*]}")" || true
echo "เสร็จ · ย้อนกลับ: bash scripts/load-images.sh $BK"
