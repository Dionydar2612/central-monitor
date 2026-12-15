import { ConflictException, Injectable } from '@nestjs/common';

// lock ในหน่วยความจำ (backend instance เดียว แบบเดียวกับ container-lock / build-lock)
//   service: 1 action ต่อ (เครื่อง, service) · script: 1 run ต่อ (เครื่อง, script) · import: 1 ต่อ profile
@Injectable()
export class ActionLockService {
  private locked = new Map<string, string>();

  acquire(key: string, busyMessage: string) {
    if (this.locked.has(key)) throw new ConflictException(busyMessage);
    this.locked.set(key, new Date().toISOString());
  }

  release(key: string) {
    this.locked.delete(key);
  }

  isLocked(key: string) {
    return this.locked.has(key);
  }
}
