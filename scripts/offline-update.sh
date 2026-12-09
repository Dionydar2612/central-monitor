#!/usr/bin/env bash
# =====================================================================
# offline-update.sh - อัปเดตเครื่อง central ที่ออกเน็ตไม่ได้ จากชุด cm-offline-*.tar (ทำจาก cm-update บนเครื่องที่มีเน็ต)
# ---------------------------------------------------------------------
#   tar -xf cm-offline-<วันเวลา>-<commit>.tar      (ได้ images.tar.gz / src.tar.gz / offline-update.sh / VERSION.txt)
#   bash offline-update.sh                         หาโฟลเดอร์โปรเจกต์เองจาก container central-api
#   bash offline-update.sh --dir /path/to/central-monitor
#
#   1) สำรอง config/puller.yaml + docker/.env + image เดิม -> data/state/update-backup/<เวลา>-offline/
#   2) วางโค้ดใหม่ทับ (ไม่แตะ config/puller.yaml, docker/.env, keys/, data/)
#   3) docker load image
#   4) install.sh --keep แบบไม่ build (CM_NO_BUILD=1) -> restart ด้วย image ที่โหลดมา
#   ย้อนกลับ: docker load -i <โฟลเดอร์สำรอง>/images-before.tar แล้ววางโค้ดเดิม (git checkout / ชุด offline ก่อนหน้า)
# =====================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
DIR=""
[ "${1:-}" = "--dir" ] && DIR="${2:-}"
for f in images.tar.gz src.tar.gz; do
  [ -f "$HERE/$f" ] || { echo "[ERROR] ไม่พบ $f ข้าง offline-update.sh (แตกไฟล์ cm-offline-*.tar ก่อน: tar -xf <ไฟล์>)" >&2; exit 1; }
done
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
if [ -z "$DIR" ]; then
  WD="$($DOCKER inspect central-api -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true)"
  [ -n "$WD" ] && DIR="$WD/.."
fi
[ -n "$DIR" ] && [ -f "$DIR/install.sh" ] || { echo "[ERROR] หาโฟลเดอร์โปรเจกต์ไม่เจอ ระบุเอง: bash offline-update.sh --dir /path/to/central-monitor" >&2; exit 1; }
ROOT="$(cd "$DIR" && pwd)"; cd "$ROOT"
OWNER="$(stat -c %U "$ROOT")"
AS=(); [ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ] && AS=(sudo -u "$OWNER")
echo "โปรเจกต์: $ROOT"; cat "$HERE/VERSION.txt" 2>/dev/null || true

say() { printf '\n==> %s\n' "$*"; }
BK="data/state/update-backup/$(date +%Y%m%d-%H%M%S)-offline"
say "1/4 สำรองค่าเดิม + image เดิม -> $BK/"
mkdir -p "$BK"
[ -f config/puller.yaml ] && cp -p config/puller.yaml "$BK/puller.yaml"
[ -f docker/.env ] && cp -p docker/.env "$BK/.env"
OLD=(); for i in central-monitor-central-api:latest central-monitor-puller:local central-deploy-manager:local; do
  $DOCKER image inspect "$i" >/dev/null 2>&1 && OLD+=("$i"); done
[ "${#OLD[@]}" -gt 0 ] && $DOCKER save -o "$BK/images-before.tar" "${OLD[@]}"
ls -1d data/state/update-backup/*-offline/ 2>/dev/null | sort | head -n -3 | xargs -r rm -rf

say "2/4 วางโค้ดใหม่"
"${AS[@]}" tar -xzf "$HERE/src.tar.gz" -C "$ROOT" --exclude=config/puller.yaml --exclude=docker/.env --exclude='keys/*' --exclude='data/*'
[ -f "$BK/puller.yaml" ] && cp -p "$BK/puller.yaml" config/puller.yaml
[ -f "$BK/.env" ] && cp -p "$BK/.env" docker/.env

say "3/4 โหลด image"
$DOCKER load -i "$HERE/images.tar.gz"

say "4/4 restart ด้วย image ที่โหลดมา (install.sh --keep ไม่ build)"
CM_NO_BUILD=1 bash install.sh --keep
echo; echo "อัปเดตเสร็จ · สำรองไว้ที่ $ROOT/$BK"
