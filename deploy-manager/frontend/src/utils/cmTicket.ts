// Prompts for a CM ticket number before a state-changing operation. Returns
// the trimmed ticket string, or null if the user cancelled / left it blank
// (callers should abort the action when this returns null). Combines the
// "are you sure" confirmation with the mandatory CM ticket entry in one step.
export function promptCmTicket(actionLabel: string): string | null {
  const ticket = window.prompt(`ยืนยัน "${actionLabel}"\n\nกรุณากรอกเลขที่ CM ticket ที่เกี่ยวข้อง:`);
  if (ticket === null) return null;
  const trimmed = ticket.trim();
  if (!trimmed) {
    window.alert('ต้องกรอกเลขที่ CM ticket ก่อนดำเนินการ');
    return null;
  }
  return trimmed;
}
