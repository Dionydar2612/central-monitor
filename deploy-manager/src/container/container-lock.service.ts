import { ConflictException, Injectable } from '@nestjs/common';

@Injectable()
export class ContainerLockService {
  private locked = new Set<string>();

  private key(targetId: number, service: string) {
    return `${targetId}:${service}`;
  }

  acquire(targetId: number, service: string) {
    const key = this.key(targetId, service);
    if (this.locked.has(key)) {
      throw new ConflictException(
        `Another operation is already running for "${service}" on this target`,
      );
    }
    this.locked.add(key);
  }

  release(targetId: number, service: string) {
    this.locked.delete(this.key(targetId, service));
  }
}
