import { apiFetch } from './client';

export interface TerminalResult {
  tab: string;
  target: string;
  generatedAt: string;
  output: string;
  exitCode: number | null;
}

export function fetchTabs(): Promise<string[]> {
  return apiFetch('/terminal/tabs');
}

export function fetchTerminalView(targetId: number, tab: string): Promise<TerminalResult> {
  return apiFetch(`/terminal/${targetId}/${tab}`);
}
