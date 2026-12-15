// quote ค่าเดียวสำหรับ sh (ใช้กับทุก path / ชื่อที่มาจากผู้ใช้หรือฐานข้อมูล)
export function shQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// เก็บเฉพาะท้ายข้อความ (log ยาว)
export function keepTail(text: string, max: number): string {
  return text.length > max ? `...(ตัดส่วนต้นออก ${text.length - max} ตัวอักษร)...\n${text.slice(text.length - max)}` : text;
}
