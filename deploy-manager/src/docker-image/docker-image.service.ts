import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SshKeyService } from '../ssh-key/ssh-key.service';
import { SshExecService } from '../terminal/ssh-exec.service';

const PS_MARKER = '===PS===';
const IMAGES_MARKER = '===IMAGES===';
const INSPECT_MARKER = '===INSPECT===';
const COMPOSE_MARKER = '===COMPOSEFILE===';

interface ComposePsRow {
  Service: string;
  Image: string;
}

interface RawImageRow {
  repository: string;
  tag: string;
  id: string;
  size: string;
}

export interface ImageEntry {
  repository: string;
  tag: string;
  id: string;
  size: string;
  createdAt: string | null;
  usedByService: string | null;
  inUse: boolean;
  rank: number; // 0 = most recently built for this repository
  canDelete: boolean;
  reasonIfNotDeletable: string | null;
}

export interface ServiceImageGroup {
  serviceName: string;
  images: ImageEntry[];
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

// Splits an image ref like "myrepo:v1.2" or "registry:5000/myrepo:v1.2" into
// { repository, tag }. Falls back to tag "latest" if no tag is present.
function splitRepoTag(imageRef: string): { repository: string; tag: string } {
  const lastColon = imageRef.lastIndexOf(':');
  if (lastColon === -1) {
    return { repository: imageRef, tag: 'latest' };
  }
  const afterColon = imageRef.slice(lastColon + 1);
  if (afterColon.includes('/')) {
    // the colon was part of a registry host:port, not a tag separator
    return { repository: imageRef, tag: 'latest' };
  }
  return { repository: imageRef.slice(0, lastColon), tag: afterColon };
}

@Injectable()
export class DockerImageService {
  constructor(
    private prisma: PrismaService,
    private sshKeyService: SshKeyService,
    private sshExecService: SshExecService,
    private auditService: AuditService,
  ) {}

  private async connectionParams(userId: number, targetId: number) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    if (!target) throw new NotFoundException('Target machine not found');
    if (!target.composeFilePath) {
      throw new BadRequestException('เครื่องนี้ไม่ได้ตั้งค่า docker compose (เลือก compose ที่หน้า Hosts)');
    }
    const privateKey = await this.sshKeyService.getDecryptedPrivateKeyForUserAndTarget(
      userId,
      targetId,
    );
    const sudoPrefix = await this.sshKeyService.getSudoPrefixForUserAndTarget(userId, targetId);
    const sudoPassword = await this.sshKeyService.getDecryptedSudoPasswordForUserAndTarget(
      userId,
      targetId,
    );
    return {
      host: target.host,
      port: target.port,
      username: await this.sshKeyService.getRemoteUserForUserAndTarget(userId, targetId, target.sshUsername),
      privateKey,
      sudoPrefix,
      sudoPassword: sudoPassword ?? undefined,
      composeDir: path.dirname(target.composeFilePath),
      composeFile: path.basename(target.composeFilePath),
    };
  }

  private async gatherRawData(userId: number, targetId: number) {
    const conn = await this.connectionParams(userId, targetId);

    const script = [
      `cd ${shQuote(conn.composeDir)}`,
      `echo '${PS_MARKER}'`,
      `docker compose -f ${shQuote(conn.composeFile)} ps -a --format json`,
      `echo '${IMAGES_MARKER}'`,
      `docker images --format '{{.Repository}}\\t{{.Tag}}\\t{{.ID}}\\t{{.Size}}'`,
      `echo '${INSPECT_MARKER}'`,
      `docker inspect --format '{{.Id}}\\t{{.Created}}' \\$(docker images -q | sort -u) 2>/dev/null`,
      `echo '${COMPOSE_MARKER}'`,
      `cat ${shQuote(conn.composeFile)}`,
    ].join(' && ');

    const result = await this.sshExecService.exec({
      host: conn.host,
      port: conn.port,
      username: conn.username,
      privateKey: conn.privateKey,
      command: `${conn.sudoPrefix}sh -c "${script.replace(/"/g, '\\"')}"`,
      sudoPassword: conn.sudoPassword,
      timeoutMs: 30000,
    });

    if (result.code !== 0) {
      const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
      throw new BadRequestException(`Failed to read image data from target: ${message.slice(0, 2000)}`);
    }

    return this.parseRawOutput(result.stdout);
  }

  private parseRawOutput(stdout: string) {
    const psIdx = stdout.indexOf(PS_MARKER);
    const imagesIdx = stdout.indexOf(IMAGES_MARKER);
    const inspectIdx = stdout.indexOf(INSPECT_MARKER);
    const composeIdx = stdout.indexOf(COMPOSE_MARKER);

    const psSection = stdout.slice(psIdx + PS_MARKER.length, imagesIdx);
    const imagesSection = stdout.slice(imagesIdx + IMAGES_MARKER.length, inspectIdx);
    const inspectSection = stdout.slice(inspectIdx + INSPECT_MARKER.length, composeIdx);
    const composeSection = stdout.slice(composeIdx + COMPOSE_MARKER.length);

    const psRows: ComposePsRow[] = psSection
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l));

    const imageRows: RawImageRow[] = imagesSection
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((l) => {
        const [repository, tag, id, size] = l.split('\t');
        return { repository, tag, id, size };
      })
      .filter((row) => row.repository !== '<none>' && row.tag !== '<none>');

    const createdByFullId = new Map<string, string>();
    inspectSection
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .forEach((l) => {
        const [fullId, created] = l.split('\t');
        if (fullId && created) createdByFullId.set(fullId, created);
      });

    function findCreatedFor(shortId: string): string | null {
      for (const [fullId, created] of createdByFullId) {
        const bare = fullId.replace(/^sha256:/, '');
        if (bare.startsWith(shortId)) return created;
      }
      return null;
    }

    return { psRows, imageRows, findCreatedFor, composeFileText: composeSection };
  }

  async listImages(userId: number, targetId: number): Promise<ServiceImageGroup[]> {
    const { psRows, imageRows, findCreatedFor, composeFileText } = await this.gatherRawData(
      userId,
      targetId,
    );

    const inUseImageRefs = new Set(psRows.map((r) => r.Image));

    const groups: ServiceImageGroup[] = [];

    for (const psRow of psRows) {
      const { repository } = splitRepoTag(psRow.Image);
      const matching = imageRows.filter((r) => r.repository === repository);

      const withCreated = matching.map((r) => ({
        ...r,
        createdAt: findCreatedFor(r.id),
      }));

      withCreated.sort((a, b) => {
        const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return bTime - aTime;
      });

      const images: ImageEntry[] = withCreated.map((r, index) => {
        const refString = `${r.repository}:${r.tag}`;
        const inUseByContainer = inUseImageRefs.has(refString);
        const inUseByComposeFile = composeFileText.includes(refString);
        const inUse = inUseByContainer || inUseByComposeFile;
        const isOldEnough = index >= 3;

        let reasonIfNotDeletable: string | null = null;
        if (inUse) reasonIfNotDeletable = 'ยังถูกใช้งานอยู่ (container หรือ docker-compose.yml ปัจจุบัน)';
        else if (!isOldEnough) reasonIfNotDeletable = 'อยู่ใน 3 เวอร์ชันล่าสุดของ service นี้';

        return {
          repository: r.repository,
          tag: r.tag,
          id: r.id,
          size: r.size,
          createdAt: r.createdAt,
          usedByService: inUseByContainer ? psRow.Service : null,
          inUse,
          rank: index,
          canDelete: !inUse && isOldEnough,
          reasonIfNotDeletable,
        };
      });

      groups.push({ serviceName: psRow.Service, images });
    }

    return groups;
  }

  async deleteImage(
    userId: number,
    targetId: number,
    repository: string,
    tag: string,
    cmTicket: string,
  ) {
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });

    return this.auditService.wrap(
      {
        userId,
        operationType: 'image.delete',
        targetId,
        targetName: target?.name,
        detail: `${repository}:${tag}`,
        cmTicket,
      },
      async () => {
        // Re-validate both conditions fresh, to avoid acting on a stale cached list.
        const groups = await this.listImages(userId, targetId);
        let found: ImageEntry | null = null;
        for (const group of groups) {
          const match = group.images.find((img) => img.repository === repository && img.tag === tag);
          if (match) {
            found = match;
            break;
          }
        }

        if (!found) {
          throw new NotFoundException(`Image ${repository}:${tag} not found on this target`);
        }
        if (!found.canDelete) {
          throw new BadRequestException(
            `Cannot delete ${repository}:${tag}: ${found.reasonIfNotDeletable ?? 'condition not met'}`,
          );
        }

        const conn = await this.connectionParams(userId, targetId);
        const result = await this.sshExecService.exec({
          host: conn.host,
          port: conn.port,
          username: conn.username,
          privateKey: conn.privateKey,
          command: `${conn.sudoPrefix}docker rmi ${shQuote(`${repository}:${tag}`)}`,
          sudoPassword: conn.sudoPassword,
        });

        if (result.code !== 0) {
          const message = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
          throw new BadRequestException(`Failed to delete image: ${message.slice(0, 2000)}`);
        }

        return { repository, tag, deleted: true };
      },
    );
  }
}
