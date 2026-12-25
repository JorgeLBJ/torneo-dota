import { serve } from '@hono/node-server';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { openTournament, setUpMethods } from './helpers/registrations.js';

// A browser shows an answer only once it has finished sending. One that arrives while a big screenshot is still on
// its way, because nobody needs the picture any more, ends in «connection reset» instead of the page that explains it.

const MB = 1024 * 1024;
let t: PlayerApp;
let server: ReturnType<typeof serve>;
let socket: Socket;

beforeEach(async () => {
  t = await makePlayerApp();
  setUpMethods(t.repo);
  openTournament(t.repo);
  await new Promise<void>((ready) => (server = serve({ fetch: t.app.fetch, port: 0 }, () => ready())));
});
afterEach(() => {
  socket.destroy();
  server.close();
  t.db.close();
});

/** Sends a form of `size` bytes in two halves. Returns what the server had answered at each point. */
async function sendSlowly(path: string, size: number, cookie = ''): Promise<{ halfway: string; end: string }> {
  const port = (server.address() as AddressInfo).port;
  let answer = '';
  let failed = '';
  socket = connect(port, '127.0.0.1');
  socket.on('data', (chunk) => (answer += chunk.toString()));
  socket.on('error', (error) => (failed = error.message));
  const write = (data: string | Buffer) => new Promise<void>((done) => socket.write(data, () => done()));
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  await write(
    [`POST ${path} HTTP/1.1`, `Host: localhost:${port}`, `Origin: http://localhost:${port}`, 'Content-Type: multipart/form-data; boundary=x', `Content-Length: ${size}`, cookie && `Cookie: ${cookie}`, '', '']
      .filter((line, index) => line !== '' || index > 5)
      .join('\r\n'),
  );
  await write(Buffer.alloc(size / 2, 'a'));
  // Longer than the server library waits for a body nobody reads.
  await wait(900);
  const halfway = answer || failed;
  await write(Buffer.alloc(size / 2, 'a'));
  for (let i = 0; i < 40 && !answer && !failed; i += 1) await wait(50);
  return { halfway, end: failed || answer };
}

describe('an answer that needs no screenshot', () => {
  it('waits for the whole form when the session is over', async () => {
    const { halfway, end } = await sendSlowly('/cuenta/torneos/relampago-enero/inscribirme', 2 * MB);
    expect(halfway).toBe('');
    expect(end).toMatch(/^HTTP\/1\.1 303/);
    expect(end.toLowerCase()).toContain('location: /cuenta/entrar?torneo=relampago-enero');
  });

  it('waits for the whole form when the picture is too big', async () => {
    const { id, email } = await t.addPlayer();
    expect(id).toBeGreaterThan(0);
    const { halfway, end } = await sendSlowly('/cuenta/torneos/relampago-enero/inscribirme', 12 * MB, await t.enter(email));
    expect(halfway).toBe('');
    expect(end).toMatch(/^HTTP\/1\.1 303/);
    expect(end.toLowerCase()).toContain('location: /cuenta/torneos/relampago-enero/inscribirme');
  });

  it('does not wait for a form no browser would send', async () => {
    const { halfway } = await sendSlowly('/admin/pagos/manual', 80 * MB);
    expect(halfway).not.toBe('');
  });
});
