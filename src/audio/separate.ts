const SEPARATOR = "http://127.0.0.1:8787";

export interface SeparatorStatus {
  ready: boolean;
  device?: string | null;
  model?: string | null;
  error?: string | null;
}

export async function separatorStatus(): Promise<SeparatorStatus | null> {
  try {
    const response = await fetch(`${SEPARATOR}/health`, { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as SeparatorStatus;
  } catch {
    return null;
  }
}

/** Wait until the local model is loaded. Returns null if the server never answers. */
export async function waitForSeparator(timeoutMs: number): Promise<SeparatorStatus | null> {
  const started = performance.now();
  let sawServer = false;
  while (performance.now() - started < timeoutMs) {
    const status = await separatorStatus();
    if (status) {
      sawServer = true;
      if (status.ready) return status;
      if (status.error) throw new Error(status.error);
    } else if (sawServer) {
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return null;
}

export async function separateDrums(file: File): Promise<ArrayBuffer> {
  const response = await fetch(`${SEPARATOR}/separate`, {
    method: "POST",
    headers: { "X-Filename": encodeURIComponent(file.name || "audio.wav") },
    body: file,
  });
  if (!response.ok) {
    const detail = (await response.text()).trim();
    throw new Error(detail.slice(0, 240) || "Drum separation failed");
  }
  return response.arrayBuffer();
}
