import net from 'node:net';

/**
 * A tiny loopback bridge between Node and the Android service.
 *
 * Why a socket instead of the nodejs-mobile channel: the channel only delivers
 * to a running React instance, and the whole point of this app is that bots
 * keep running after the window is gone. A TCP socket on 127.0.0.1 works
 * whether or not a window exists.
 *
 * Frame: one JSON object per line, both directions. Clients may come and go;
 * the engine does not care how many are listening.
 *
 * @param {{port:number, host?:string, onLine:(line:string)=>void}} options
 */
export function createBridge({ port, host = '127.0.0.1', onLine }) {
  /** @type {Set<import('node:net').Socket>} */
  const clients = new Set();
  let onListening = null;
  let lastError = null;

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    clients.add(socket);
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.trim()) onLine(line);
      }
      // A client that never sends a newline must not grow without bound.
      if (buffer.length > 1_000_000) buffer = '';
    });
    socket.on('error', () => {
      clients.delete(socket);
      socket.destroy();
    });
    socket.on('close', () => clients.delete(socket));
  });

  server.on('error', (error) => {
    lastError = error;
    onListening?.(error);
    onListening = null;
  });

  server.listen(port, host, () => {
    onListening?.(null);
    onListening = null;
  });

  return {
    /** Sends one already-serialized event to every connected client. */
    broadcast(line) {
      const frame = `${line}\n`;
      for (const socket of clients) {
        try {
          socket.write(frame);
        } catch {
          clients.delete(socket);
        }
      }
    },
    /** Resolves once the port is bound; rejects with the bind error. */
    ready() {
      if (server.listening) return Promise.resolve();
      return new Promise((resolve, reject) => {
        onListening = (error) => (error ? reject(error) : resolve());
        // The listener is one-shot; a second caller waits on the same promise.
      });
    },
    get error() {
      return lastError;
    },
    /** The bound address, so a test (or the app) can use port 0. */
    get address() {
      return server.address();
    },
    get clientCount() {
      return clients.size;
    },
    close() {
      for (const socket of clients) socket.destroy();
      clients.clear();
      server.close();
    }
  };
}
