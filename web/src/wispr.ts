/* Wispr Flow recording path. Filled in at build step 7. */
export interface WisprRecording {
  finish(): Promise<{ ok: true; text: string; ms: number } | { ok: false; reason: string }>;
}
export async function startWisprRecording(_onLevel: (v: number) => void): Promise<WisprRecording | null> {
  return null;
}
