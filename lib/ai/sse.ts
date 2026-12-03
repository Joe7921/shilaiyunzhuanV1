/** Read SSE data frames in browsers and Workers, including split UTF-8/CRLF chunks. */
export async function* sseData(stream: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let lines: string[] = [];
  let size = 0;
  let ended = false;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  function line(value: string): string | null {
    if (!value) {
      const data = lines.length ? lines.join('\n') : null;
      lines = []; size = 0;
      return data;
    }
    if (value.startsWith('data:')) {
      const content = value.slice(5).replace(/^ /, '');
      size += content.length;
      if (size > 128_000) throw Error('流式消息过长，请重试。');
      lines.push(content);
    }
    return null;
  }
  try {
    signal?.throwIfAborted();
    while (true) {
      const result = await reader.read();
      signal?.throwIfAborted();
      if (result.done) { buffer += decoder.decode(); ended = true; }
      else buffer += decoder.decode(result.value, { stream: true });
      let index: number;
      while ((index = buffer.search(/[\r\n]/)) !== -1) {
        if (!ended && buffer[index] === '\r' && index === buffer.length - 1) break;
        const value = buffer.slice(0, index);
        const separator = buffer[index] === '\r' && buffer[index + 1] === '\n' ? 2 : 1;
        buffer = buffer.slice(index + separator);
        const data = line(value);
        if (data !== null) yield data;
      }
      if (buffer.length > 128_000) throw Error('流式消息过长，请重试。');
      if (ended) break;
    }
    if (buffer) line(buffer.replace(/\r$/, ''));
    const last = line('');
    if (last !== null) yield last;
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!ended) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
