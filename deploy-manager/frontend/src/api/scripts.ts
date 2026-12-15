import { apiFetch } from './client';
import type { Access } from './services';

export interface ScriptJobSummary {
  id: number;
  status: 'running' | 'success' | 'failed';
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
  cmTicket?: string;
  user?: { email: string; displayName: string | null; centralUsername: string | null };
}

export interface ScriptDef {
  id: number;
  targetId: number;
  label: string;
  description: string | null;
  scriptPath: string;
  workingDir: string | null;
  useSudo: boolean;
  timeoutMin: number;
  lastJob: ScriptJobSummary | null;
  configKey: string;
  configFiles: number;
  running: boolean;
}

export interface ScriptJob extends ScriptJobSummary {
  log: string;
  cmTicket: string;
  script: { id: number; label: string; scriptPath: string; targetName: string };
}

export type ScriptInput = Pick<ScriptDef, 'label' | 'description' | 'scriptPath' | 'workingDir' | 'useSudo' | 'timeoutMin'>;

export function listScripts(targetId: number): Promise<{ access: Access; items: ScriptDef[] }> {
  return apiFetch(`/targets/${targetId}/scripts`);
}

export function runScript(id: number, cmTicket: string): Promise<{ jobId: number }> {
  return apiFetch(`/scripts/${id}/run`, { method: 'POST', body: JSON.stringify({ cmTicket }) });
}

export function getScriptJob(jobId: number): Promise<ScriptJob> {
  return apiFetch(`/script-jobs/${jobId}`);
}

export function listScriptJobs(scriptId: number): Promise<ScriptJobSummary[]> {
  return apiFetch(`/scripts/${scriptId}/jobs`);
}

export function createScript(targetId: number, data: Partial<ScriptInput>): Promise<ScriptDef> {
  return apiFetch(`/targets/${targetId}/scripts`, { method: 'POST', body: JSON.stringify(data) });
}

export function updateScript(id: number, data: Partial<ScriptInput>): Promise<ScriptDef> {
  return apiFetch(`/scripts/${id}`, { method: 'PUT', body: JSON.stringify(data) });
}

export function deleteScript(id: number) {
  return apiFetch(`/scripts/${id}`, { method: 'DELETE' });
}
