# ทดสอบ API ของ Deploy Manager (ไม่ต้องมีเครื่องจริง)

SSH server จำลอง (`fakessh.js`) รันคำสั่งด้วย bash ในเครื่องนี้ โดยมี `sudo` / `docker` / `cp` จำลองใน `fakebin/`
(รหัส sudo ต่อ user ตั้งในไฟล์ `sudo-<user>`: `password:<รหัส>` · `nopasswd` · `requiretty` · `none` · `pam:<prompt>|<รหัส>`)

```
cd deploy-manager
pnpm install && npx prisma generate && npx nest build     # ต้องมี dist/src/main.js
cd test-harness && ./run.sh && node api-test.js            # 91 กรณี: v1.1 - v1.7
```

`run.sh` สร้างฐานข้อมูลใหม่ทุกครั้ง (apply ทุก migration) แล้วเปิด backend ที่พอร์ต 3999 + SSH จำลองที่ 2222
ใช้ /opt/app และ /tmp ของเครื่องที่รัน (ห้ามรันบนเครื่อง production)
