import { apiFetch } from './client';

export interface UserEntry {
  id: number;
  email: string;
  displayName: string | null;
  role: 'ADMIN' | 'STAFF';
  authProvider: string;
  localLoginEnabled: boolean;
  ms365LoginEnabled: boolean;
  ms365LinkedEmail: string | null;
  failedLoginCount: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUserInput {
  email: string;
  displayName?: string;
  role: 'ADMIN' | 'STAFF';
  password: string;
  localLoginEnabled?: boolean;
  ms365LoginEnabled?: boolean;
  ms365LinkedEmail?: string;
}

export interface UpdateUserInput {
  displayName?: string;
  role?: 'ADMIN' | 'STAFF';
  localLoginEnabled?: boolean;
  ms365LoginEnabled?: boolean;
  ms365LinkedEmail?: string | null;
}

export function listUsers(): Promise<UserEntry[]> {
  return apiFetch('/users');
}

export function createUser(input: CreateUserInput): Promise<UserEntry> {
  return apiFetch('/users', { method: 'POST', body: JSON.stringify(input) });
}

export function updateUser(id: number, input: UpdateUserInput): Promise<UserEntry> {
  return apiFetch(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export function resetUserPassword(id: number, newPassword: string) {
  return apiFetch(`/users/${id}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
  });
}

export function unlockUser(id: number) {
  return apiFetch(`/users/${id}/unlock`, { method: 'POST' });
}

export function deleteUser(id: number) {
  return apiFetch(`/users/${id}`, { method: 'DELETE' });
}
