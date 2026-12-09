#!/usr/bin/env bash
# =====================================================================
# export-offline.sh - ทำ "ชุดอัปเดต offline" สำหรับเครื่อง central ที่ออกเน็ตไม่ได้
# ---------------------------------------------------------------------
#   cm-update            ทำให้อัตโนมัติหลัง build เสร็จทุกครั้ง (ปิดได้: cm-update --no-export)
#   cm-update --export   ทำชุดจาก image ที่มีอยู่ตอนนี้ (ไม่ดึงโค้ด / ไม่ build)
#   bash scripts/export-offline.sh [--all] [--with-base]
#        --all        ใส่ทุก image (ไม่ดูว่าเปลี่ยนไหม) เช่น เครื่องปลายทางข้ามการอัปเดตไปหลายรอบ
#        --with-base  ใส่ image สำเร็จรูป (OpenSearch / OTel / Prometheus ...) ด้วย (ไฟล์ใหญ่มาก)
#
# ส่งเฉพาะ image ที่เปลี่ยนจากชุดก่อน และ "แยกไฟล์ทีละ image" ห้ามรวมกัน:
#   <โฟลเดอร์ส่งออก>/cm-offline-<วันเวลา>-<commit>/
#     central-api.tar.gz      (เฉพาะเมื่อเปลี่ยน) หน้าเว็บ + API
#     central-puller.tar.gz   (เฉพาะเมื่อเปลี่ยน) ดึง metric / log / User Analytics
#     deploy-manager.tar.gz   (เฉพาะเมื่อเปลี่ยน) Deploy Manager
#     src.tar.gz              โค้ดของ commit นี้ (ไม่มี .env / keys / data / puller.yaml)
#     offline-update.sh       สคริปต์ติดตั้งบนเครื่องปลายทาง
#     README.txt              บอกว่าอัปเดต image ตัวไหน / ไฟล์ไหน / ใช้ทำอะไร
# "เปลี่ยน" = image ID ต่างจากที่ส่งออกครั้งก่อน (จำไว้ใน data/state/export-images.txt)
# โฟลเดอร์ส่งออก: CM_EXPORT_DIR ใน docker/.env ปริยาย <โปรเจกต์>/dist · เก็บ CM_EXPORT_KEEP ชุดล่าสุด (ปริยาย 3)
# สร้างเสร็จแล้วย้าย (mv) ไปที่ CM_EXPORT_MOVE_TO · ปริยายบน WSL = โฟลเดอร์ Downloads ของ Windows (เช่น /mnt/c/Users/<ชื่อ>/Downloads)
#   ไม่ต้องการย้าย: CM_EXPORT_MOVE_TO=none · ที่ Downloads ไม่ลบชุดเก่าให้ (ลบเองเมื่อไม่ใช้)
# =====================================================================
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
ROOT="$PWD"
ALL=0; WITH_BASE=0
for a in "$@"; do case "$a" in --all) ALL=1 ;; --with-base) WITH_BASE=1; ALL=1 ;; esac; done

envval() { [ -f docker/.env ] && sed -n "s/^$1=//p" docker/.env | tail -1 | tr -d '"'"'"'\r' || true; }
OUT_DIR="${CM_EXPORT_DIR:-$(envval CM_EXPORT_DIR)}"; OUT_DIR="${OUT_DIR:-$ROOT/dist}"
KEEP="${CM_EXPORT_KEEP:-$(envval CM_EXPORT_KEEP)}"; KEEP="${KEEP:-3}"
STATE="$ROOT/data/state/export-images.txt"
MOVE_TO="${CM_EXPORT_MOVE_TO:-$(envval CM_EXPORT_MOVE_TO)}"
if [ -z "$MOVE_TO" ] && grep -qi microsoft /proc/version 2>/dev/null && command -v cmd.exe >/dev/null 2>&1; then
  WP="$(cd /mnt/c 2>/dev/null && cmd.exe /c "echo %USERPROFILE%" 2>/dev/null | tr -d '\r' || true)"
  [ -n "$WP" ] && [ -d "$(wslpath -u "$WP" 2>/dev/null)/Downloads" ] && MOVE_TO="$(wslpath -u "$WP")/Downloads"
fi
[ "$MOVE_TO" = "none" ] && MOVE_TO=""
DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
OWNER="$(stat -c %U "$ROOT")"
GIT=(git -c "safe.directory=$ROOT")
if [ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ]; then GIT=(sudo -u "$OWNER" git -c "safe.directory=$ROOT"); fi

# ไฟล์ | image | service ใน compose | ใช้ทำอะไร
LIST="central-api|central-monitor-central-api:latest|central-api|หน้าเว็บ + API
central-puller|central-monitor-puller:local|central-puller|ดึง metric / log / แจ้งเตือน / User Analytics
deploy-manager|central-deploy-manager:local|deploy-backend|Deploy Manager (พอร์ต 8091)"
if [ "$WITH_BASE" -eq 1 ]; then
  while read -r img; do
    [ -n "$img" ] || continue
    f="base-$(echo "$img" | tr '/:' '__')"; LIST+=$'\n'"$f|$img||image สำเร็จรูป"
  done < <(grep -E '^\s+image:' docker/docker-compose.yml | awk '{print $2}' | grep -v ':local$' | sort -u)
fi

last_id() { [ -f "$STATE" ] && awk -v i="$1" '$1==i{print $2}' "$STATE" | tail -1 || true; }
COMMIT="$("${GIT[@]}" rev-parse --short HEAD)"
NAME="cm-offline-$(date +%Y%m%d-%H%M)-$COMMIT"
DEST="$OUT_DIR/$NAME"
mkdir -p "$DEST.part"
trap 'rm -rf "$DEST.part"' EXIT

CHANGED=(); NEWSTATE=""
while IFS='|' read -r file img svc what; do
  id="$($DOCKER image inspect -f '{{.Id}}' "$img" 2>/dev/null || true)"
  [ -n "$id" ] || continue
  NEWSTATE+="$img $id"$'\n'
  if [ "$ALL" -eq 1 ] || [ "$id" != "$(last_id "$img")" ]; then
    echo "บันทึก $img -> $file.tar.gz"
    $DOCKER save "$img" | gzip -1 > "$DEST.part/$file.tar.gz"
    CHANGED+=("$file|$img|$svc|$what")
  fi
done <<< "$LIST"

"${GIT[@]}" archive --format=tar.gz -o "$DEST.part/src.tar.gz" HEAD
cp scripts/offline-update.sh "$DEST.part/offline-update.sh"
{
  echo "ชุดอัปเดต offline: $NAME"
  echo "โค้ด: $("${GIT[@]}" log -1 --format='%h %ad %s' --date=short)"
  echo "สร้างเมื่อ: $(date '+%F %T')"
  echo
  if [ "${#CHANGED[@]}" -eq 0 ]; then
    echo "image ที่อัปเดต: ไม่มี (image เหมือนชุดก่อน) -> อัปเดตเฉพาะโค้ด / config (src.tar.gz)"
  else
    echo "image ที่อัปเดต (${#CHANGED[@]} ตัว · แยกไฟล์ละ 1 image):"
    for c in "${CHANGED[@]}"; do IFS='|' read -r f i s w <<< "$c"; echo "  $f.tar.gz  ->  $i  (service: ${s:--}) : $w"; done
  fi
  echo
  echo "ติดตั้งบนเครื่องปลายทาง: คัดลอกทั้งโฟลเดอร์นี้ แล้วรัน  bash offline-update.sh"
  echo "  (ต้องติดตั้งชุด offline ทุกชุดตามลำดับ ถ้าข้ามชุด ให้เครื่องต้นทางทำชุดเต็ม: bash scripts/export-offline.sh --all)"
} > "$DEST.part/README.txt"
mv "$DEST.part" "$DEST"
trap - EXIT
printf '%s' "$NEWSTATE" > "$STATE"
if [ "$(id -u)" -eq 0 ] && [ "$OWNER" != "root" ]; then chown -R "$OWNER": "$DEST" "$STATE" 2>/dev/null || true; fi
ls -1d "$OUT_DIR"/cm-offline-*/ 2>/dev/null | sort | head -n "-$KEEP" | xargs -r rm -rf

SIZE="$(du -sh "$DEST" | cut -f1)"
if [ -n "$MOVE_TO" ]; then
  if mkdir -p "$MOVE_TO" 2>/dev/null && mv "$DEST" "$MOVE_TO/"; then DEST="$MOVE_TO/$NAME"
  else echo "[WARN] ย้ายไป $MOVE_TO ไม่สำเร็จ -> ชุดยังอยู่ที่ $DEST"; fi
fi
echo
cat "$DEST/README.txt"
echo "โฟลเดอร์: $DEST ($SIZE)"
case "$DEST" in /mnt/[a-z]/*) echo "Windows : $(wslpath -w "$DEST" 2>/dev/null || echo "$DEST")" ;; esac
