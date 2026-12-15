import { ConflictException, Injectable } from '@nestjs/common';

// lock ต่อเครื่อง: ราย service (up / down) และทั้ง stack (Up / Down ทั้งหมด) กันกันเอง
//   ระหว่าง stack ทำงาน -> ราย service และ stack ซ้อนถูกปฏิเสธ (409) · มี service ทำงานอยู่ -> stack ถูกปฏิเสธ
@Injectable()
export class ContainerLockService {
  private locked = new Set<string>();
  private stacks = new Set<number>();

  private key(targetId: number, service: string) {
    return `${targetId}:${service}`;
  }

  acquire(targetId: number, service: string) {
    if (this.stacks.has(targetId)) {
      throw new ConflictException('กำลัง Up / Down ทั้งหมดของเครื่องนี้อยู่ (รอให้เสร็จก่อน)');
    }
    const key = this.key(targetId, service);
    if (this.locked.has(key)) {
      throw new ConflictException(`Another operation is already running for "${service}" on this target`);
    }
    this.locked.add(key);
  }

  release(targetId: number, service: string) {
    this.locked.delete(this.key(targetId, service));
  }

  acquireStack(targetId: number) {
    if (this.stacks.has(targetId)) throw new ConflictException('กำลัง Up / Down ทั้งหมดของเครื่องนี้อยู่แล้ว');
    const busy = [...this.locked].filter((k) => k.startsWith(`${targetId}:`)).map((k) => k.slice(String(targetId).length + 1));
    if (busy.length) throw new ConflictException(`มี service กำลังทำงานอยู่: ${busy.join(', ')} (รอให้เสร็จก่อน)`);
    this.stacks.add(targetId);
  }

  releaseStack(targetId: number) {
    this.stacks.delete(targetId);
  }
}
