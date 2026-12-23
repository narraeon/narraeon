// Test-only probe of the browser's actual POST SSE reads. Observe the bytes
// consumed by the client; do not tee the stream or read ahead.
export function probeObservationFetch(path, onOpen, onEvent, onFault) {
  const original = globalThis.fetch;
  globalThis.fetch = async function (input, init) {
    const url =
      typeof input === "string" ? input : (input.url ?? String(input));
    if (!url.includes(path)) return original.call(this, input, init);
    let response;
    try {
      response = await original.call(this, input, init);
    } catch (error) {
      onFault("error");
      throw error;
    }
    if (!response.ok || response.body === null) {
      onFault("error");
      return response;
    }
    onOpen();
    const stream = response.body;
    const getReader = stream.getReader.bind(stream);
    stream.getReader = (...args) => {
      const reader = getReader(...args);
      const read = reader.read.bind(reader);
      const decoder = new TextDecoder();
      let buffer = "";
      reader.read = async () => {
        let next;
        try {
          next = await read();
        } catch (error) {
          if (!init?.signal?.aborted) onFault("error");
          throw error;
        }
        if (!next.done) {
          buffer += decoder.decode(next.value, { stream: true });
          let separator;
          while ((separator = buffer.indexOf("\n\n")) >= 0) {
            const frame = buffer.slice(0, separator);
            buffer = buffer.slice(separator + 2);
            const lines = frame.split("\n");
            const event = lines.find((line) => line.startsWith("event: "));
            if (event === "event: failure") onFault("failure");
            else if (event === "event: observation")
              onEvent({
                lastEventId: lines
                  .find((line) => line.startsWith("id: "))
                  ?.slice(4),
                data: lines
                  .filter((line) => line.startsWith("data: "))
                  .map((line) => line.slice(6))
                  .join("\n"),
              });
          }
        }
        return next;
      };
      return reader;
    };
    return response;
  };
}
