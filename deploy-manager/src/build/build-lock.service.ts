import { ConflictException, Injectable } from '@nestjs/common';

@Injectable()
export class BuildLockService {
  private locked = new Set<number>();

  acquire(targetId: number) {
    if (this.locked.has(targetId)) {
      throw new ConflictException('A build is already running for this target');
    }
    this.locked.add(targetId);
  }

  release(targetId: number) {
    this.locked.delete(targetId);
  }
}
