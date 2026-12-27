// Instrument transport rather than EventSource: the first-party client now
// consumes an independent read-only POST response stream.
export function installObservationProbe(options?: {
  blockKind?: string;
  captureTabletop?: boolean;
}): void {
  interface Source {
    url: string;
    open: boolean;
    muted: boolean;
    interrupt: (terminal: boolean) => void;
  }
  const nativeFetch = window.fetch.bind(window);
  const sources: Source[] = [];
  const tabletopSnapshots: string[] = [];
  let gapText: string | undefined;
  let muteFutureAuthoringSources = false;
  const encoder = new TextEncoder();
  window.fetch = async (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      window.location.href,
    );
    if (url.pathname !== "/api/runtime/v1/events")
      return nativeFetch(input, init);
    if (url.searchParams.get("kind") === options?.blockKind)
      return new Response("{}", { status: 403 });

    const response = await nativeFetch(input, init);
    if (!response.ok || response.body === null) return response;
    const upstream = response.body.getReader();
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const source: Source = {
      url: url.href,
      open: true,
      muted:
        muteFutureAuthoringSources && /kind=(setting|revision)/u.test(url.href),
      interrupt: () => undefined,
    };
    sources.push(source);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const stop = (terminal: boolean, requested = false): void => {
          if (!source.open) return;
          source.open = false;
          signal?.removeEventListener("abort", aborted);
          void upstream.cancel().catch(() => undefined);
          try {
            if (terminal) {
              controller.enqueue(
                encoder.encode(
                  'event: failure\ndata: {"message":"Fixture observation failure"}\n\n',
                ),
              );
              controller.close();
            } else if (requested)
              controller.error(new Error("Fixture disconnect"));
            else controller.close();
          } catch {
            // Fetch may already have been aborted by the application.
          }
        };
        const aborted = () => stop(false);
        source.interrupt = (terminal) => stop(terminal, true);
        signal?.addEventListener("abort", aborted, { once: true });
        if (signal?.aborted) {
          aborted();
          return;
        }
        const pump = async (): Promise<void> => {
          const decoder = new TextDecoder();
          let buffer = "";
          try {
            while (source.open) {
              const chunk = await upstream.read();
              if (chunk.done || !source.open) break;
              buffer += decoder.decode(chunk.value, { stream: true });
              for (;;) {
                const boundary = /\r?\n\r?\n/.exec(buffer);
                if (!boundary) break;
                let frame = buffer.slice(0, boundary.index);
                buffer = buffer.slice(boundary.index + boundary[0].length);
                if (frame.includes("event: observation")) {
                  const data = frame
                    .split(/\r?\n/)
                    .find((line) => line.startsWith("data: "))
                    ?.slice(6);
                  if (data !== undefined && source.url.includes("kind=play")) {
                    if (
                      options?.captureTabletop &&
                      data.includes('"hiddenResolution":true')
                    )
                      tabletopSnapshots.push(data);
                    if (gapText !== undefined) {
                      const { update } = JSON.parse(data) as {
                        update: { kind: string; deltas?: { text: string }[] };
                      };
                      if (
                        update.kind === "play_delta" &&
                        update.deltas?.some((delta) => delta.text === gapText)
                      ) {
                        gapText = undefined;
                        frame = frame.replace(
                          /(^id: .*:)(\d+)$/m,
                          (_match, prefix: string, sequence: string) =>
                            prefix + String(Number(sequence) + 1),
                        );
                      }
                    }
                  }
                }
                if (!source.open) break;
                if (!source.muted)
                  controller.enqueue(encoder.encode(frame + "\n\n"));
              }
            }
            stop(false);
          } catch {
            stop(false, true);
          }
        };
        void pump();
      },
      cancel() {
        source.open = false;
        return upstream.cancel();
      },
    });
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  };
  const playSources = () =>
    sources.filter(({ url }) => url.includes("kind=play"));
  const authoringSources = () =>
    sources.filter(({ url }) => /kind=(setting|revision)/u.test(url));
  Object.assign(window, {
    tabletopSnapshots,
    skipPlayDeltaSequence: (text: string) => {
      gapText = text;
    },
    playObservationCount: () => playSources().length,
    isPlayObservationReady: () => playSources().some(({ open }) => open),
    interruptPlayObservation: (terminal: boolean) => {
      for (const source of playSources()) source.interrupt(terminal);
    },
    silencePlayObservation: () => {
      for (const source of playSources()) source.muted = true;
    },
    authoringObservationReady: () =>
      authoringSources().some(({ open }) => open),
    silenceAuthoringObservation: (includeFuture = false) => {
      if (includeFuture) muteFutureAuthoringSources = true;
      for (const source of authoringSources()) source.muted = true;
    },
    interruptAuthoringObservation: (terminal: boolean) => {
      for (const source of authoringSources()) source.interrupt(terminal);
    },
  });
}
