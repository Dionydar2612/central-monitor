#!/usr/bin/env bash
# =====================================================================
# offline-update.sh - อัปเดตเครื่อง central ที่ออกเน็ตไม่ได้ จากโฟลเดอร์ชุด cm-offline-<วันเวลา>-<commit>/
#   (ทำจาก cm-update บนเครื่องที่มีเน็ต · ดู README.txt ในโฟลเดอร์ว่าอัปเดต image ตัวไหน)
# ---------------------------------------------------------------------
#   bash offline-update.sh                         หาโฟลเดอร์โปรเจกต์เองจาก container central-api
#   bash offline-update.sh --dir /path/to/central-monitor
#
#   1) สำรอง config/puller.yaml + docker/.env + image เดิม (เฉพาะตัวที่จะอัปเดต) -> data/state/update-backup/<เวลา>-offline/
#   2) วางโค้ดใหม่ทับ (ไม่แตะ config/puller.yaml, docker/.env, keys/, data/)
#   3) docker load ทีละไฟล์ (*.tar.gz ยกเว้น src.tar.gz)
#   4) install.sh --keep แบบไม่ build (CM_NO_BUILD=1) -> restart ด้วย image ที่โหลดมา
#   ย้อนกลับ: docker load -i <โฟลเดอร์สำรอง>/<ไฟล์>.tar แล้วติดตั้งชุด offline ก่อนหน้าซ้ำ
# =====================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
DIR=""
[ "${1:-}" = "--dir" ] && DIR="${2:-}"
[ -f "$HERE/src.tar.gz" ] || { echo "[ERROR] ไม่พบ src.tar.gz ข้าง offline-update.sh (คัดลอกมาทั้งโฟลเดอร์ cm-offline-*)" >&2; exit 1; }
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
if [ -z "$DIR" ]; then
  WD="$($DOCKER inspect central-api -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true)"
  [ -n "$WD" ] && DIR="$WD/.."
fi
if [ -z "$DIR" ] || [ ! -f "$DIR/install.sh" ]; then
  echo "[ERROR] หาโฟลเดอร์โปรเจกต์ไม่เจอ ระบุเอง: bash offline-update.sh --dir /path/to/central-monitor" >&2; exit 1
fi
ROOT="$(cd "$DIR" && pwd)"; cd "$ROOT"
OWNER="$(stat -c %U "$ROOT")"
AS=(); if [ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ]; then AS=(sudo -u "$OWNER"); fi
echo "โปรเจกต์: $ROOT"; cat "$HERE/README.txt" 2>/dev/null || true
mapfile -t IMGFILES < <(ls -1 "$HERE"/*.tar.gz 2>/dev/null | grep -v '/src\.tar\.gz$' || true)

say() { printf '\n==> %s\n' "$*"; }
BK="data/state/update-backup/$(date +%Y%m%d-%H%M%S)-offline"
say "1/4 สำรองค่าเดิม + image เดิม -> $BK/"
mkdir -p "$BK"
[ -f config/puller.yaml ] && cp -p config/puller.yaml "$BK/puller.yaml"
[ -f docker/.env ] && cp -p docker/.env "$BK/.env"
for f in "${IMGFILES[@]}"; do
  n="$(basename "$f" .tar.gz)"
  for img in $(tar -xzOf "$f" manifest.json 2>/dev/null | python3 -c 'import json,sys; [print(t) for m in json.load(sys.stdin) for t in (m.get("RepoTags") or [])]' 2>/dev/null); do
    if $DOCKER image inspect "$img" >/dev/null 2>&1; then $DOCKER save -o "$BK/$n.tar" "$img" && echo "สำรอง $img -> $BK/$n.tar"; fi
  done
done
ls -1d data/state/update-backup/*-offline/ 2>/dev/null | sort | head -n -3 | xargs -r rm -rf

say "2/4 วางโค้ดใหม่"
"${AS[@]}" tar -xzf "$HERE/src.tar.gz" -C "$ROOT" --exclude=config/puller.yaml --exclude=docker/.env --exclude='keys/*' --exclude='data/*'
[ -f "$BK/puller.yaml" ] && cp -p "$BK/puller.yaml" config/puller.yaml
[ -f "$BK/.env" ] && cp -p "$BK/.env" docker/.env

say "3/4 โหลด image (${#IMGFILES[@]} ไฟล์)"
[ "${#IMGFILES[@]}" -eq 0 ] && echo "ไม่มี image ในชุดนี้ (อัปเดตเฉพาะโค้ด)"
for f in "${IMGFILES[@]}"; do echo "- $(basename "$f")"; $DOCKER load -i "$f"; done

say "4/4 restart ด้วย image ที่โหลดมา (install.sh --keep ไม่ build)"
CM_NO_BUILD=1 bash install.sh --keep
echo; echo "อัปเดตเสร็จ · สำรองไว้ที่ $ROOT/$BK"
