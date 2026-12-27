import type { FC } from 'hono/jsx';
import type { PaymentLogEntry, PaymentMethod } from '../../db/repository.js';
import { isConfigured, METHOD_INFO, type AccountField, type PaymentAccount } from '../../domain/payment-methods.js';
import { METHOD_NAMES, PAY_METHODS, type PayMethod } from '../../domain/registrations.js';
import { shortDateTime } from '../../format/human.js';
import { MethodIcon, MethodTag } from '../../icons.js';
import { accountVersion } from '../../services/payment-methods.js';
import { PageHead } from './parts.js';

export const BASE = '/admin/medios-de-pago';

/** A rejected save: what was typed and what is wrong with it. */
export interface Rejected {
  method: PayMethod;
  typed: PaymentAccount;
  errors: Partial<Record<AccountField | 'qr', string>>;
  /** A good picture that came with wrong fields: a browser cannot send it back by itself. */
  qrDropped: boolean;
}

export interface Screen {
  methods: PaymentMethod[];
  log: PaymentLogEntry[];
  timeZone: string;
  /** Methods a tournament accepts that are not configured yet. */
  missing: PayMethod[];
  rejected?: Rejected;
  /** What the last save did, told in the card it happened in. */
  /** `refused`: nothing was saved, and why. */
  saved?: { method: PayMethod; message: string; refused: boolean };
  /** The history shows one method, or all of them. */
  filter?: PayMethod;
  highlightNewest: boolean;
  player: string | null;
  phone: { value: string; error?: string; message?: string };
}

const WHAT_IS_MISSING: Record<PayMethod, string> = {
  yape: 'su número y su titular',
  bcp: 'su número de cuenta o su CCI y su titular',
  bizum: 'su número y su titular',
  iban: 'su IBAN y su titular',
};

const QrField: FC<{ entry: PaymentMethod; rejected?: Rejected }> = ({ entry, rejected }) => {
  const error = rejected?.errors.qr ?? (rejected?.qrDropped ? 'Vuelve a elegir la imagen: todavía no se guardó.' : undefined);
  const { qr } = entry;
  return (
    <div class="qr-field" role="group" aria-labelledby="yape-qr-l" data-qr>
      <span id="yape-qr-l">QR de Yape (opcional)</span>
      <div class="qr-line">
        {qr ? <img src={`${BASE}/qr?v=${qr.version}`} alt="QR que verán los jugadores" data-qr-img /> : <img alt="QR que verán los jugadores" data-qr-img hidden />}
        <div>
          <b data-qr-name>{qr?.fileName ?? ''}</b>
          <span>
            <button class="btn sm" type="button" data-qr-pick hidden>
              {qr ? 'Cambiar QR' : 'Subir QR'}
            </button>
            <button class="btn sm ghost" type="button" data-qr-clear hidden>
              Quitar QR
            </button>
          </span>
        </div>
      </div>
      {/* What a browser without JavaScript uses. */}
      <label class="f qr-native">
        Imagen del QR de Yape
        <input type="file" name="qr" accept="image/png,image/jpeg,image/webp" data-qr-file />
      </label>
      {qr ? (
        <label class="f check qr-native">
          <input type="checkbox" name="qr_remove" value="1" data-qr-remove /> Quitar el QR al guardar
        </label>
      ) : null}
      <span class="err-text" role="alert" data-qr-error hidden={!error}>
        {error ?? ''}
      </span>
      <span class="hint" data-qr-hint>
        En tu app de Yape: menú, «Mi QR», «Comparte y descarga tu QR» y «Descargar».
      </span>
    </div>
  );
};

const AccountCard: FC<{ entry: PaymentMethod; screen: Screen }> = ({ entry, screen }) => {
  const { method, visible } = entry;
  const name = METHOD_NAMES[method];
  const rejected = screen.rejected?.method === method ? screen.rejected : undefined;
  const last = screen.log.find((item) => item.method === method);
  return (
    <article class="card account" id={`medio-${method}`} aria-labelledby={`medio-${method}-h`}>
      <header>
        <MethodIcon method={method} size={52} />
        <div>
          <h2 id={`medio-${method}-h`}>{name}</h2>
          <p>{METHOD_INFO[method].place}</p>
        </div>
      </header>
      <form method="post" action={`${BASE}/${method}`} enctype={method === 'yape' ? 'multipart/form-data' : undefined} novalidate id={`datos-${method}`}>
        <input type="hidden" name="seen" value={accountVersion(entry)} />
        <div class="fields">
          {METHOD_INFO[method].fields.map((field) => {
            const id = `${method}-${field.id}`;
            const error = rejected?.errors[field.id];
            const mode = field.id === 'holder' ? {} : method === 'iban' ? { autocapitalize: 'characters', spellcheck: false } : { inputmode: 'numeric' as const };
            return (
              <div class={method === 'iban' && field.id === 'account' ? 'f wide' : 'f'}>
                <label for={id}>{field.label}</label>
                <input
                  id={id}
                  name={field.id}
                  autocomplete="off"
                  value={rejected ? rejected.typed[field.id] : entry[field.id]}
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby={`${id}-${error ? 'e' : 'h'}`}
                  {...mode}
                />
                {error ? (
                  <span class="err-text" id={`${id}-e`}>
                    {error}
                  </span>
                ) : (
                  <span class="hint" id={`${id}-h`}>
                    {field.hint}
                  </span>
                )}
              </div>
            );
          })}
          {method === 'yape' ? <QrField entry={entry} rejected={rejected} /> : null}
        </div>
      </form>
      <div class="foot">
        <form method="post" action={`${BASE}/${method}/visible`}>
          <label class="switch">
            <input type="checkbox" role="switch" name="visible" value="1" checked={visible} disabled={!isConfigured(entry)} aria-label={`Mostrar ${name} a los jugadores`} data-visible />
            <span>{visible ? 'Visible para los jugadores' : 'Oculto para los jugadores'}</span>
          </label>
          {isConfigured(entry) ? (
            <noscript>
              <button class="btn sm" type="submit">
                Aplicar visibilidad
              </button>
            </noscript>
          ) : null}
        </form>
        <button class="btn pri" type="submit" form={`datos-${method}`}>
          Guardar {name}
        </button>
        {screen.saved?.method === method ? (
          <p role={screen.saved.refused ? 'alert' : 'status'} class={screen.saved.refused ? 'err-text' : undefined}>
            {screen.saved.message}
          </p>
        ) : null}
        <p class="last">
          {last ? (
            <>
              Último cambio: {shortDateTime(last.createdAt, screen.timeZone)}, por {last.author}
              <a href={`${BASE}?ver=historial&medio=${method}#historial`}>Ver historial</a>
            </>
          ) : (
            'Todavía sin configurar.'
          )}
        </p>
      </div>
    </article>
  );
};

const History: FC<{ screen: Screen }> = ({ screen }) => {
  const { log, filter } = screen;
  const list = filter ? log.filter((entry) => entry.method === filter) : log;
  const tabs = [undefined, ...PAY_METHODS];
  return (
    <section class="card log" id="historial" aria-labelledby="log-title">
      <div>
        <h2 id="log-title">Historial de cambios</h2>
        <p class="lead">Cada cambio se registra solo. Nadie puede editarlo ni borrarlo.</p>
      </div>
      <nav class="qtabs" aria-label="Filtrar el historial">
        {tabs.map((method) => (
          <a href={`${BASE}?ver=historial${method ? `&medio=${method}` : ''}#historial`} aria-current={method === filter ? 'true' : undefined}>
            {method ? METHOD_NAMES[method] : 'Todos'} <b>{method ? log.filter((entry) => entry.method === method).length : log.length}</b>
          </a>
        ))}
      </nav>
      <div class="scroll-x">
        <table class="cards">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Medio</th>
              <th>Qué cambió</th>
              <th>Quién</th>
            </tr>
          </thead>
          <tbody>
            {list.map((entry, i) => (
              <tr class={screen.highlightNewest && i === 0 ? 'fresh' : undefined}>
                <td data-label="Fecha" class="num">
                  {shortDateTime(entry.createdAt, screen.timeZone)}
                </td>
                <td data-label="Medio">
                  <MethodTag method={entry.method} />
                </td>
                <td data-label="Qué cambió">
                  <ul class="num">
                    {entry.first ? <li class="muted">Primera configuración</li> : null}
                    {entry.changes.map(([label, before, after]) => (
                      <li>
                        {label}:{' '}
                        {before ? (
                          <>
                            <del>{before}</del> <span class="sr-only">cambió a</span>
                            <span aria-hidden="true">→</span>{' '}
                          </>
                        ) : null}
                        <ins>{after || 'vacío'}</ins>
                      </li>
                    ))}
                  </ul>
                </td>
                <td data-label="Quién">{entry.author}</td>
              </tr>
            ))}
            {list.length === 0 ? (
              <tr>
                <td colspan={4} class="muted">
                  {filter ? `Todavía no hay cambios de ${METHOD_NAMES[filter]}.` : 'Todavía no hay cambios.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const PaymentMethodsPage: FC<{ screen: Screen }> = ({ screen }) => {
  const { phone } = screen;
  return (
    <>
      <PageHead title="Medios de pago" sub="Las cuentas donde pagan los jugadores. Sirven para todos los torneos.">
        {screen.player ? (
          <a class="btn" href={screen.player} target="_blank" rel="noopener">
            Ver como jugador
          </a>
        ) : null}
      </PageHead>
      {screen.missing.map((method) => (
        <div class="flash warn" role="status">
          Los jugadores no ven {METHOD_NAMES[method]} hasta que guardes {WHAT_IS_MISSING[method]}.
        </div>
      ))}
      <div class="accounts">
        {screen.methods.map((entry) => (
          <AccountCard entry={entry} screen={screen} />
        ))}
      </div>
      <History screen={screen} />
      <form class="card contact" id="contact" method="post" action={`${BASE}/whatsapp`} novalidate>
        <h2>WhatsApp de ayuda</h2>
        <p>Se abre desde «Escribir por WhatsApp» cuando un jugador necesita ayuda. Si lo dejas vacío, ese botón no se muestra.</p>
        <div class="copyline">
          <label class="f">
            Número (opcional)
            <input
              name="phone"
              type="tel"
              autocomplete="off"
              value={phone.value}
              aria-invalid={phone.error ? 'true' : undefined}
              aria-describedby={phone.error ? 'phone-e' : undefined}
            />
          </label>
          <button class="btn" type="submit">
            Guardar número
          </button>
        </div>
        {phone.error ? (
          <span class="err-text" id="phone-e" role="alert">
            {phone.error}
          </span>
        ) : null}
        {phone.message ? <p role="status">{phone.message}</p> : null}
      </form>
    </>
  );
};
