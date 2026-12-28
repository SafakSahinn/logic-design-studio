// A minimal GDB remote serial protocol client for the GUI tests: connects to a GDB server row's port, sends packets
// one at a time and returns each reply's payload (acks are sent and skipped). Not a debugger: just enough to see that
// the server a window started answers as gdb would see it.
import { connect } from 'node:net';

const checksum = (s) => [...Buffer.from(s, 'latin1')].reduce((a, b) => (a + b) & 0xff, 0).toString(16).padStart(2, '0');

/** Sends `packets` (payloads, e.g. '?', 'g', 'D') to 127.0.0.1:port; resolves with the reply payloads */
export function rsp(port, packets, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = connect({ host: '127.0.0.1', port });
    const replies = [];
    let buf = '';
    let i = 0;
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`no reply to ${JSON.stringify(packets[i])} after ${timeoutMs} ms (got ${JSON.stringify(replies)})`));
    }, timeoutMs);
    const next = () => {
      if (i >= packets.length) {
        clearTimeout(timer);
        sock.end();
        resolve(replies);
        return;
      }
      sock.write(`$${packets[i]}#${checksum(packets[i])}`);
    };
    sock.on('connect', next);
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      for (;;) {
        buf = buf.replace(/^[+-]+/, '');
        const m = /^\$([^#]*)#[0-9a-fA-F]{2}/.exec(buf);
        if (!m) break;
        buf = buf.slice(m[0].length);
        sock.write('+');
        replies.push(m[1]);
        i++;
        // a detach ends the session: the server may close without more
        next();
      }
    });
  });
}
