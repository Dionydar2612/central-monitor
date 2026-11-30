import { apiFetch } from './client';

export interface Ms365Settings {
  enabled: boolean;
  tenantId: string | null;
  clientId: string | null;
  redirectUri: string | null;
  clientSecretSet: boolean;
  updatedAt: string;
}

export interface UpdateMs365SettingsInput {
  enabled?: boolean;
  tenantId?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
}

export function getMs365Settings(): Promise<Ms365Settings> {
  return apiFetch('/ms365-settings');
}

export function updateMs365Settings(input: UpdateMs365SettingsInput): Promise<Ms365Settings> {
  return apiFetch('/ms365-settings', { method: 'PATCH', body: JSON.stringify(input) });
}
