// ไฟล์ config ของอะไร: ชื่อ compose service · managed:<id> = Service · script:<id> = Script (ตรงกับ backend src/common/config-owner.ts)
export const managedKey = (id: number) => `managed:${id}`;
export const scriptKey = (id: number) => `script:${id}`;

export function ownerKind(key: string): 'compose' | 'service' | 'script' {
  if (/^managed:\d+$/.test(key)) return 'service';
  if (/^script:\d+$/.test(key)) return 'script';
  return 'compose';
}
