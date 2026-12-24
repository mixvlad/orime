import type { IncomingMessage, ServerResponse } from "node:http";

export const NOTES_ROOT: string;
export function mimeFor(filePath: string): string;
export function safeResolve(relPath: string): string;
export function runGitAutoCommit(message?: string): Promise<{
  committed: boolean;
  enabled: boolean;
  dirty: number;
  hasRemote: boolean;
  lastCommit: string | null;
}>;
export function createNotesApi(): {
  handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
};
