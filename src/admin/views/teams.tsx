import { useContext } from 'hono/jsx';
import type { FC } from 'hono/jsx';
import { HEROES, getHero } from '../../data/heroes.js';
import type { Team } from '../../db/repository.js';
import { teamColor } from './layout.js';
import { assetUrl } from '../../assets.js';
import { resolveEmblem } from '../../domain/emblem.js';
import { EmblemPicture, EmblemSourcesContext } from '../../emblem-view.js';
import { PageHead, Select, heroImage } from './parts.js';
import { TeamBoard, type Board } from './team-players.js';

const ATTRS: [string, string][] = [
  ['any', 'Todos'],
  ['str', 'Fuerza'],
  ['agi', 'Agilidad'],
  ['int', 'Inteligencia'],
  ['all', 'Universal'],
];

/** JSON safe to inline in a <script> element (no "</script>" or HTML comment breakouts). */
const inlineJson = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

/**
 * The team's emblem in ONE compact row: thumbnail (custom image, else hero portrait, else code tile), the source of
 * that emblem, and a single "Cambiar" menu. Every change made here is staged in the row by the page script and only
 * saved with the row's "Guardar"; the attributes below are the saved state it restores on "Deshacer".
 */
const EmblemCell: FC<{ formId: string; team?: Team; imagesEnabled: boolean }> = ({ formId, team, imagesEnabled }) => {
  const hero = team?.hero ? getHero(team.hero) : undefined;
  const custom = Boolean(team?.imageKey) && imagesEnabled;
  const label = custom ? 'Imagen propia' : hero ? hero.name : 'Sin emblema';
  // What the viewer shows at real size: the @2x WebP (the 1x as fallback), or the hero's own portrait.
  const emblem = team ? resolveEmblem(team, useContext(EmblemSourcesContext)) : undefined;
  const view =
    team && emblem?.kind === 'image'
      ? { full: emblem.src2x, fallback: emblem.src }
      : team && emblem?.kind === 'hero'
        ? { full: emblem.src, fallback: undefined }
        : undefined;
  return (
    <div
      class="emblem-cell"
      data-emblem-cell
      data-has-image={custom ? '1' : '0'}
      data-saved-src={emblem?.kind === 'image' ? emblem.src : undefined}
      data-saved-src2x={emblem?.kind === 'image' ? emblem.src2x : undefined}
      data-hero-name={hero?.name}
      data-code={team?.code}
      data-color={team ? teamColor(team.id) : undefined}
      data-team-name={team?.name}
    >
      <input type="hidden" name="hero" form={formId} value={team?.hero ?? ''} data-hero-input />
      <button
        type="button"
        class="emblem-thumb"
        data-emblem-thumb
        data-emblem-view
        disabled={!view}
        aria-label={view && team ? `Ver emblema de ${team.name}` : undefined}
        data-full={view?.full}
        data-fallback={view?.fallback}
        data-name={team?.name}
        data-source={view ? label : undefined}
      >
        {team && custom ? (
          <EmblemPicture team={team} eager />
        ) : hero ? (
          <img src={heroImage(hero.slug)} alt="" />
        ) : (
          <span class="emblem-code" style={team ? `--tc:${teamColor(team.id)}` : undefined}>
            {team ? team.code : '?'}
          </span>
        )}
      </button>
      <span class="emblem-label" title={label}>
        <span data-emblem-label>{label}</span>
        <span class="unsaved" data-unsaved hidden>
          Sin guardar
        </span>
      </span>
      <details class="emblem-menu" data-emblem-menu>
        <summary class="btn sm">
          Cambiar <span aria-hidden="true">▾</span>
        </summary>
        <div class="emblem-pop" role="group" aria-label="Cambiar emblema">
          <button type="button" data-hero-pick={formId} data-team-id={team ? String(team.id) : ''} data-team-label={team ? team.name : 'el nuevo equipo'}>
            Elegir héroe
          </button>
          {team && imagesEnabled ? (
            <>
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden data-image-file aria-label={`Imagen del equipo ${team.code}`} />
              <button type="button" data-image-pick data-team-label={team.name}>
                Subir imagen
              </button>
              <button type="button" class="danger" data-remove-image data-team-label={team.name} hidden={!custom}>
                Quitar imagen
              </button>
            </>
          ) : null}
        </div>
      </details>
    </div>
  );
};

/** Lightbox for the emblem thumbnails (filled in by admin.js). */
const EmblemViewer: FC = () => (
  <dialog id="emblemViewer" class="viewer-modal" aria-labelledby="emblemViewerCaption">
    <button class="viewer-close" type="button" data-viewer-close aria-label="Cerrar">
      ×
    </button>
    <div class="viewer-scroll">
      <img id="emblemViewerImage" alt="" />
    </div>
    <p id="emblemViewerCaption" class="viewer-caption"></p>
  </dialog>
);

/** Shared confirmations of the emblem menu (filled in by admin.js). */
const EmblemDialogs: FC = () => (
  <>
    <dialog id="removeImageDialog" class="confirm-modal" aria-labelledby="removeImageTitle">
      <h2 id="removeImageTitle">¿Quitar la imagen?</h2>
      <p>
        <span data-remove-team></span> dejará de usar esta imagen y volverá a su héroe anterior o a su código. Se aplicará cuando guardes los cambios.
      </p>
      <div class="actions">
        <button class="btn" type="button" autofocus data-dialog-cancel>
          Cancelar
        </button>
        <button class="btn danger" type="button" data-remove-confirm>
          Quitar imagen
        </button>
      </div>
    </dialog>
    <dialog id="discardAllDialog" class="confirm-modal" aria-labelledby="discardAllTitle">
      <h2 id="discardAllTitle">¿Descartar todos los cambios?</h2>
      <p>Se perderá lo que hayas escrito, elegido o recortado en las filas sin guardar.</p>
      <div class="actions">
        <button class="btn" type="button" autofocus data-dialog-cancel>
          Cancelar
        </button>
        <button class="btn danger" type="button" data-discard-confirm>
          Descartar todo
        </button>
      </div>
    </dialog>
    <dialog id="replaceImageDialog" class="confirm-modal" aria-labelledby="replaceImageTitle">
      <h2 id="replaceImageTitle">¿Reemplazar la imagen propia por el héroe?</h2>
      <p>La imagen se quitará cuando guardes los cambios; el héroe la sustituye en toda la web.</p>
      <div class="actions">
        <button class="btn" type="button" autofocus data-dialog-cancel>
          Cancelar
        </button>
        <button class="btn pri" type="button" data-replace-confirm>
          Reemplazar por el héroe
        </button>
      </div>
    </dialog>
  </>
);

/** Crop dialog: the admin frames the picture at 16:9 (the avatar slot) before it is uploaded. */
const ImageModal: FC = () => (
  <>
    <link rel="stylesheet" href={assetUrl('vendor/cropperjs/cropper.min.css')} />
    <script src={assetUrl('vendor/cropperjs/cropper.min.js')} defer></script>
    <dialog id="imageModal" class="image-modal" aria-labelledby="imageTitle">
      <div class="hm-head">
        <h2 id="imageTitle" style="margin:0">
          Imagen para <span id="imageTeam" style="color:var(--gold)"></span>
        </h2>
      </div>
      <p class="flash error" id="imageError" role="alert" hidden></p>
      <div class="im-layout" id="imageEditor">
        <div class="im-stage">
          <div class="im-fill" id="cropFill" hidden></div>
          <img id="cropImage" alt="Imagen que se va a recortar" />
        </div>
        <div class="im-side">
          <p class="muted" style="margin:0;font-size:12px">
            Arrastra para encuadrar. Acerca o aleja con la rueda, pellizcando o con el control. El recorte es 16:9, como
            el espacio del héroe; lo que la imagen no cubra se rellena con el fondo.
          </p>
          <label class="im-zoom">
            <span>Zoom</span>
            <input type="range" id="cropZoom" min="0" max="100" value="0" step="1" />
          </label>
          <div class="actions">
            <button class="btn sm" type="button" id="cropFit">
              Ajustar completa
            </button>
            <button class="btn sm" type="button" id="cropRotate">
              Girar 90°
            </button>
          </div>
          <fieldset class="im-bg">
            <legend>Fondo</legend>
            <label>
              <input type="radio" name="cropBg" value="blur" checked />
              <span>Desenfocado</span>
            </label>
            <label>
              <input type="radio" name="cropBg" value="dark" />
              <span>Oscuro</span>
            </label>
            <label>
              <input type="radio" name="cropBg" value="clear" />
              <span>Transparente</span>
            </label>
          </fieldset>
          <div class="im-previews" aria-hidden="true">
            <div class="im-prev-item">
              <div class="im-preview im-preview-lg"></div>
              <span class="muted">Tarjeta</span>
            </div>
            <div class="im-prev-item">
              <div class="im-preview im-preview-md"></div>
              <span class="muted">Tabla</span>
            </div>
            <div class="im-prev-item">
              <div class="im-preview im-preview-sm"></div>
              <span class="muted">Chip</span>
            </div>
          </div>
        </div>
      </div>
      <div class="actions im-foot">
        <button class="btn" type="button" id="cropCancel">
          Cancelar
        </button>
        <button class="btn pri" type="button" id="cropSave">
          Usar imagen
        </button>
      </div>
    </dialog>
  </>
);

/** Without JavaScript the hero is a plain select; the page script has the picker with portraits instead. */
const HeroSelect: FC<{ formId: string; team?: Team }> = ({ formId, team }) => (
  <noscript>
    <Select name="hero" form={formId} aria-label="Héroe del emblema">
      <option value="">Sin emblema</option>
      {HEROES.map((hero) => (
        <option value={hero.slug} selected={hero.slug === team?.hero}>
          {hero.name}
        </option>
      ))}
    </Select>
  </noscript>
);

const EmblemField: FC<{ formId: string; team?: Team; imagesEnabled: boolean }> = (props) => (
  <div class="f full">
    <span>Emblema</span>
    <HeroSelect formId={props.formId} team={props.team} />
    <EmblemCell {...props} />
  </div>
);

/**
 * The editing panel of one team. Its fields point to the form below by `form=`, which is how the page script finds
 * them; the buttons stay inside the form, or that script would take them for fields with unsaved changes.
 */
const EditDialog: FC<{ base: string; team: Team; marked: boolean; open: boolean; imagesEnabled: boolean }> = ({ base, team, marked, open, imagesEnabled }) => {
  const formId = `team-${team.id}`;
  return (
    <dialog class="confirm-modal wide team-dialog" id={`edit-${team.id}`} aria-labelledby={`edit-${team.id}-title`} open={open}>
      <h2 id={`edit-${team.id}-title`}>Editar {team.name}</h2>
      <div class="tm-edit-grid" data-team-row data-team-id={String(team.id)}>
        <label class="f">
          Código
          <input class="code-input" style={`--tc:${teamColor(team.id)}`} name="code" form={formId} value={team.code} maxlength={4} required />
        </label>
        <label class="f">
          Nombre
          <input name="name" form={formId} value={team.name} maxlength={40} required />
        </label>
        <label class="f full">
          Capitán
          <input name="captain" form={formId} value={team.captain ?? ''} maxlength={40} placeholder="Opcional" readonly={marked} />
          <small data-captain-hint hidden={!marked}>
            Es el jugador marcado con la C.
          </small>
        </label>
        <EmblemField formId={formId} team={team} imagesEnabled={imagesEnabled} />
        <button class="btn sm full" type="button" data-undo hidden>
          Deshacer cambios
        </button>
      </div>
      <p class="err-text" data-edit-error role="alert" hidden></p>
      <form id={`delete-${team.id}`} method="post" action={`${base}/${team.id}/eliminar`}></form>
      <form id={formId} method="post" action={`${base}/${team.id}/editar`} class="actions">
        <button class="btn danger tm-first" type="submit" form={`delete-${team.id}`}>
          Eliminar equipo
        </button>
        <a class="btn" href={base} data-edit-cancel>
          Cancelar
        </a>
        <button class="btn" type="button" data-edit-later hidden title="Deja los cambios pendientes para guardarlos junto con los de otros equipos">
          Guardar después
        </button>
        <button class="btn pri" type="submit" data-edit-save>
          Guardar equipo
        </button>
      </form>
    </dialog>
  );
};

/** The first letter no team uses yet. */
const nextCode = (teams: Team[]): string => [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((letter) => !teams.some((team) => team.code === letter)) ?? '';

const NewDialog: FC<{ base: string; teams: Team[]; open: boolean; imagesEnabled: boolean }> = ({ base, teams, open, imagesEnabled }) => (
  <dialog class="confirm-modal wide team-dialog" id="edit-new" aria-labelledby="edit-new-title" open={open}>
    <h2 id="edit-new-title">Agregar equipo</h2>
    <div class="tm-edit-grid">
      <label class="f">
        Código
        <input class="code-input" name="code" form="team-new" value={nextCode(teams)} maxlength={4} required />
      </label>
      <label class="f">
        Nombre
        <input name="name" form="team-new" maxlength={40} placeholder="Nombre del equipo" required />
      </label>
      <label class="f full">
        Capitán
        <input name="captain" form="team-new" maxlength={40} placeholder="Opcional" />
      </label>
      <EmblemField formId="team-new" imagesEnabled={imagesEnabled} />
    </div>
    <form id="team-new" method="post" action={base} class="actions">
      <a class="btn" href={base} data-edit-cancel>
        Cancelar
      </a>
      <button class="btn pri" type="submit">
        Agregar equipo
      </button>
    </form>
  </dialog>
);

function subtitle(board: Board, hasFixture: boolean) {
  const { tournament, free } = board;
  if (!free) return hasFixture ? 'Si cambias equipos después de generar el fixture, hay que regenerarlo.' : 'Agrega los equipos y luego genera el fixture.';
  const confirmed = free.length + board.members.length;
  return (
    <>
      {confirmed === 1
        ? `El inscrito confirmado de ${tournament.name} se carga solo.`
        : `Los ${confirmed || ''}${confirmed ? ' ' : ''}inscritos confirmados de ${tournament.name} se cargan solos.`}{' '}
      <a href={`/admin/t/${tournament.id}/inscritos`}>Ver inscritos</a>
    </>
  );
}

export const TeamsView: FC<{ board: Board; hasFixture: boolean; imagesEnabled?: boolean; editing?: string }> = ({
  board,
  hasFixture,
  imagesEnabled = false,
  editing,
}) => {
  const { tournament, teams } = board;
  const base = `/admin/t/${tournament.id}/equipos`;
  const marked = new Set(board.members.filter((member) => member.captain).map((member) => member.teamId));
  const after = tournament.format === 'double_elimination' ? 'las llaves, hay que regenerarlas' : 'el fixture, hay que regenerarlo';
  return (
    <>
      <PageHead title="Equipos" sub={subtitle(board, hasFixture)}>
        {board.free ? (
          <span class="draft-saved" role="status" data-saved hidden>
            Guardado
          </span>
        ) : null}
        <a class="btn" href={`${base}?editar=nuevo`} data-edit-open="edit-new">
          ＋ Agregar equipo
        </a>
      </PageHead>
      <noscript>
        <style>{'.team-dialog .emblem-menu{display:none}'}</style>
      </noscript>
      <p class="toast tm-toast" data-board-message role="status" hidden></p>
      <div class="save-bar" data-save-bar data-batch-url={`${base}/lote`} hidden role="region" aria-label="Cambios sin guardar">
        <span class="save-text" data-save-text></span>
        <p class="save-message" data-save-message hidden role="status"></p>
        <div class="actions">
          <button class="btn" type="button" data-discard-all>
            Descartar todo
          </button>
          <button class="btn pri" type="button" data-save-all>
            <span>
              <span data-save-label>Guardar cambios</span> (<span data-save-count>0</span>)
            </span>
          </button>
        </div>
      </div>
      {/* Before the board: without JavaScript an open dialog is part of the page. */}
      {teams.map((team) => (
        <EditDialog base={base} team={team} marked={marked.has(team.id)} open={editing === String(team.id)} imagesEnabled={imagesEnabled} />
      ))}
      <NewDialog base={base} teams={teams} open={editing === 'nuevo'} imagesEnabled={imagesEnabled} />
      <div class="table-region" data-busy-region>
        <div class="card tm-wrap">
          <TeamBoard board={board} />
        </div>
        <div class="busy-overlay" data-busy hidden role="status" aria-live="polite">
          <div class="busy-box">
            <span class="spinner" aria-hidden="true"></span>
            <p data-busy-text>Guardando cambios…</p>
            <div class="busy-progress" data-busy-progress hidden>
              <span data-busy-fill></span>
            </div>
          </div>
        </div>
      </div>
      {board.free ? (
        <p class="muted small">
          Toca la C para marcar al capitán. Si cambias equipos después de generar {after}.
        </p>
      ) : null}
      <p class="muted small">
        El emblema del equipo aparece en la web pública (tarjetas de partido, tabla y playoffs) y es un héroe o su propia
        imagen, nunca los dos. Cada héroe solo puede usarlo un equipo.
        {imagesEnabled
          ? ''
          : ' Las imágenes personalizadas no están disponibles en este servidor (falta configurar el almacenamiento).'}
      </p>
      <EmblemViewer />
      {imagesEnabled ? <ImageModal /> : null}
      {imagesEnabled ? <EmblemDialogs /> : null}
      <dialog id="heroModal" class="hero-modal">
        <div class="hm-head">
          <h2 style="margin:0">
            Héroe para <span id="heroTeam" style="color:var(--gold)"></span>
          </h2>
          <button class="btn sm" type="button" data-hero-close>
            Cerrar
          </button>
        </div>
        <div class="hm-tools">
          <input id="heroSearch" placeholder="Buscar héroe…" autocomplete="off" aria-label="Buscar héroe" />
          <div class="attrs">
            {ATTRS.map(([key, label]) => (
              <button class={`btn sm${key === 'any' ? ' on' : ''}`} type="button" data-attr={key}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div class="hero-grid" id="heroGrid"></div>
      </dialog>
      <script
        type="application/json"
        id="heroes-data"
        dangerouslySetInnerHTML={{ __html: inlineJson({ heroes: HEROES }) }}
      />
    </>
  );
};
