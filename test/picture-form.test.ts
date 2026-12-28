import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serve } from '@hono/node-server';
import { connect, type AddressInfo } from 'node:net';
import sharp from 'sharp';
import { MAX_PAUSE_MS } from '../src/images/picture-form.js';
import { createTurns } from '../src/images/turns.js';
import { makePlayerApp, type PlayerApp } from './helpers/player.js';
import { openTournament, setUpMethods } from './helpers/registrations.js';

// The container has 256 MB and a form with a big screenshot takes several times its size while it is read: a few at
// the same time used to end the process, and the site with it.

const working = vi.hoisted(() => ({ now: 0, most: 0 }));
vi.mock('../src/images/process.js', async (original) => {
  const real = await original<typeof import('../src/images/process.js')>();
  return {
    ...real,
    processProofImage: async (input: Uint8Array) => {
      working.most = Math.max(working.most, ++working.now);
      try {
        return await real.processProofImage(input);
      } finally {
        working.now -= 1;
      }
    },
  };
});

describe('turns by size', () => {
  const later = () => {
    let end!: () => void;
    const promise = new Promise<void>((done) => (end = done));
    return { promise, end };
  };
  const settle = () => new Promise((done) => setTimeout(done, 0));

  it('lets in what fits and keeps the order of arrival', async () => {
    const turns = createTurns(10);
    const started: string[] = [];
    const jobs = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [name, later()])) as Record<string, ReturnType<typeof later>>;
    const run = (name: string, size: number) => turns.run(size, () => (started.push(name), jobs[name]!.promise));
    const all = [run('a', 6), run('b', 4), run('c', 8), run('d', 1)];
    await settle();
    expect(started).toEqual(['a', 'b']);
    jobs.b!.end();
    await settle();
    // «d» would fit, but «c» came first.
    expect(started).toEqual(['a', 'b']);
    jobs.a!.end();
    await settle();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    jobs.c!.end();
    jobs.d!.end();
    await Promise.all(all);
  });

  it('runs alone what is bigger than everything, and gives the turn back after a failure', async () => {
    const turns = createTurns(10);
    await expect(turns.run(99, () => Promise.reject(new Error('cut')))).rejects.toThrow('cut');
    await expect(turns.run(10, async () => 'next')).resolves.toBe('next');
  });
});

describe('several screenshots at the same time', () => {
  let t: PlayerApp;
  let server: ReturnType<typeof serve>;
  let base: string;
  const path = '/cuenta/torneos/relampago-enero/inscribirme';

  beforeEach(async () => {
    working.most = 0;
    t = await makePlayerApp();
    setUpMethods(t.repo);
    openTournament(t.repo);
    await new Promise<void>((ready) => (server = serve({ fetch: t.app.fetch, port: 0 }, () => ready())));
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    server.close();
    t.db.close();
  });

  async function send(cookie: string, operation: string, bytes = 0) {
    const drawn = await sharp({ create: { width: 600, height: 1200, channels: 3, background: '#7b2fa0' } }).png().toBuffer();
    const png = Buffer.concat([drawn, Buffer.alloc(Math.max(0, bytes - drawn.length))]);
    const form = new FormData();
    form.set('method', 'yape');
    form.set('amount_pen', '30');
    form.set('mmr', '4310');
    form.set('roles', '2');
    form.set('operation', operation);
    form.set('proof', new File([new Uint8Array(png)], 'captura.png', { type: 'image/png' }));
    return fetch(`${base}${path}`, { method: 'POST', body: form, headers: { cookie, origin: base }, redirect: 'manual' });
  }
  const signedIn = async (index: number) => {
    const { email } = await t.addPlayer({ name: `Jugador ${index}`, accountId: 7000 + index, email: `jugador-${index}@correo.example` });
    return t.enter(email);
  };

  it('registers them all, reading one by one', async () => {
    const cookies = [await signedIn(1), await signedIn(2), await signedIn(3), await signedIn(4)];
    const answers = await Promise.all(cookies.map((cookie, index) => send(cookie, String(100 + index))));
    expect(answers.map((answer) => answer.status)).toEqual([303, 303, 303, 303]);
    expect(t.db.prepare('SELECT COUNT(*) FROM registration_proofs').pluck().get()).toBe(4);
    expect(working.most).toBe(1);
  });

  /** Phones that announce a big screenshot, send its beginning and lose the signal. */
  async function stall(count: number) {
    const { port } = server.address() as AddressInfo;
    const sockets = [];
    for (let index = 0; index < count; index += 1) {
      const cookie = await signedIn(10 + index);
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => {});
      socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nOrigin: ${base}\r\nCookie: ${cookie}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 8500000\r\n\r\n--x`);
      sockets.push(socket);
    }
    await new Promise((done) => setTimeout(done, 100));
    return sockets;
  }

  it('does not make a small form wait for the phones that lost their signal', async () => {
    const other = await signedIn(1);
    const sockets = await stall(3);
    expect((await send(other, '200')).status).toBe(303);
    sockets.forEach((socket) => socket.destroy());
  });

  it('gives their turn to the next big screenshot after a while', async () => {
    const real = setTimeout;
    const clock = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => real(run, ms === MAX_PAUSE_MS ? 300 : ms)) as typeof setTimeout);
    const other = await signedIn(1);
    const sockets = await stall(4);
    expect((await send(other, '200', 2_000_000)).status).toBe(303);
    expect(t.db.prepare('SELECT COUNT(*) FROM registration_proofs').pluck().get()).toBe(1);
    sockets.forEach((socket) => socket.destroy());
    clock.mockRestore();
  });
});
