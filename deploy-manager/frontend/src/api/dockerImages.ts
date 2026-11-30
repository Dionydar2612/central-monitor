import { apiFetch } from './client';

export interface ImageEntry {
  repository: string;
  tag: string;
  id: string;
  size: string;
  createdAt: string | null;
  usedByService: string | null;
  inUse: boolean;
  rank: number;
  canDelete: boolean;
  reasonIfNotDeletable: string | null;
}

export interface ServiceImageGroup {
  serviceName: string;
  images: ImageEntry[];
}

export function listImages(targetId: number): Promise<ServiceImageGroup[]> {
  return apiFetch(`/docker-images/${targetId}`);
}

export function deleteImage(targetId: number, repository: string, tag: string, cmTicket: string) {
  return apiFetch(`/docker-images/${targetId}/delete`, {
    method: 'POST',
    body: JSON.stringify({ repository, tag, cmTicket }),
  });
}
