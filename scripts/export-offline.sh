#!/usr/bin/env bash
# =====================================================================
# export-offline.sh - ทำ "ชุดอัปเดต offline" 1 ไฟล์ สำหรับเครื่อง central ที่ออกเน็ตไม่ได้
# ---------------------------------------------------------------------
#   cm-update            ทำให้อัตโนมัติหลัง build เสร็จทุกครั้ง (ปิดได้: cm-update --no-export)
#   cm-update --export   ทำชุดจาก image ที่มีอยู่ตอนนี้ (ไม่ดึงโค้ด / ไม่ build)
#   bash scripts/export-offline.sh [--with-base]
#        --with-base  ใส่ image สำเร็จรูป (OpenSearch / OTel / Prometheus ...) ด้วย สำหรับเครื่องที่ยังไม่เคยมี (ไฟล์ใหญ่ขึ้นมาก)
#
# ผลลัพธ์: <โฟลเดอร์ส่งออก>/cm-offline-<วันเวลา>-<commit>.tar  ข้างในมี
#   images.tar.gz       image ที่ build จากโค้ดนี้ (central-api, central-puller, Deploy Manager ถ้ามี)
#   src.tar.gz          โค้ดของ commit นี้ (git archive: ไม่มี .env / keys / data / puller.yaml)
#   offline-update.sh   สคริปต์ติดตั้งบนเครื่องปลายทาง
#   VERSION.txt         commit / วันที่ / รายชื่อ image
# โฟลเดอร์ส่งออก: CM_EXPORT_DIR ใน docker/.env (เช่น /mnt/c/Users/<ชื่อ>/Downloads/cm-offline) ปริยาย <โปรเจกต์>/dist
# เก็บไว้ CM_EXPORT_KEEP ชุดล่าสุด (ปริยาย 3)
# =====================================================================
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
ROOT="$PWD"
WITH_BASE=0; [ "${1:-}" = "--with-base" ] && WITH_BASE=1

envval() { [ -f docker/.env ] && sed -n "s/^$1=//p" docker/.env | tail -1 | tr -d '"'"'"'\r' || true; }
OUT_DIR="${CM_EXPORT_DIR:-$(envval CM_EXPORT_DIR)}"; OUT_DIR="${OUT_DIR:-$ROOT/dist}"
KEEP="${CM_EXPORT_KEEP:-$(envval CM_EXPORT_KEEP)}"; KEEP="${KEEP:-3}"
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
OWNER="$(stat -c %U "$ROOT")"
GIT=(git -c "safe.directory=$ROOT")
[ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ] && GIT=(sudo -u "$OWNER" git -c "safe.directory=$ROOT")

IMAGES=()
for i in central-monitor-central-api:latest central-monitor-puller:local central-deploy-manager:local; do
  $DOCKER image inspect "$i" >/dev/null 2>&1 && IMAGES+=("$i")
done
[ "${#IMAGES[@]}" -ge 2 ] || { echo "[ERROR] ยังไม่มี image central-api / central-puller (รัน cm-update --rebuild ก่อน)" >&2; exit 1; }
if [ "$WITH_BASE" -eq 1 ]; then
  while read -r i; do
    [ -n "$i" ] && $DOCKER image inspect "$i" >/dev/null 2>&1 && [[ " ${IMAGES[*]} " != *" $i "* ]] && IMAGES+=("$i")
  done < <(grep -E '^\s+image:' docker/docker-compose.yml | awk '{print $2}' | sort -u)
fi

COMMIT="$("${GIT[@]}" rev-parse --short HEAD)"
NAME="cm-offline-$(date +%Y%m%d-%H%M)-$COMMIT"
mkdir -p "$OUT_DIR"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "image: ${IMAGES[*]}"
echo "บันทึก image (ใช้เวลาสักครู่)..."
$DOCKER save "${IMAGES[@]}" | gzip -1 > "$TMP/images.tar.gz"
"${GIT[@]}" archive --format=tar.gz -o "$TMP/src.tar.gz" HEAD
cp scripts/offline-update.sh "$TMP/offline-update.sh"
{ echo "commit: $("${GIT[@]}" log -1 --format='%h %ad %s' --date=short)"; echo "created: $(date '+%F %T')"
  echo "images: ${IMAGES[*]}"; echo "install: tar -xf $NAME.tar && bash offline-update.sh"; } > "$TMP/VERSION.txt"
tar -cf "$OUT_DIR/$NAME.tar.part" -C "$TMP" images.tar.gz src.tar.gz offline-update.sh VERSION.txt
mv "$OUT_DIR/$NAME.tar.part" "$OUT_DIR/$NAME.tar"
[ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ] && chown "$OWNER": "$OUT_DIR/$NAME.tar" 2>/dev/null || true
ls -1 "$OUT_DIR"/cm-offline-*.tar 2>/dev/null | sort | head -n "-$KEEP" | xargs -r rm -f
echo "ชุดอัปเดต offline: $OUT_DIR/$NAME.tar ($(du -h "$OUT_DIR/$NAME.tar" | cut -f1))"
echo "เครื่องปลายทาง: tar -xf $NAME.tar && bash offline-update.sh"
