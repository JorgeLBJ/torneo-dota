import { Hono } from 'hono';
import type { PlayerDeps, PlayerEnv } from '../context.js';
import { takeFlash } from '../flash.js';
import { PanelPage } from '../views/layout.js';

export function panelRoutes(_deps: PlayerDeps) {
  const app = new Hono<PlayerEnv>();
  app.get('/', (c) => {
    const player = c.get('player');
    return c.html(
      <PanelPage title="Inicio" active="panel" player={player} flash={takeFlash(c)}>
        <div class="pt-head">
          <h1>Hola, {player.name}</h1>
        </div>
      </PanelPage>,
    );
  });
  return app;
}
