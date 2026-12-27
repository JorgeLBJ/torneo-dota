import { raw } from 'hono/html';
import type { FC } from 'hono/jsx';
import { assetUrl } from './assets.js';
import { METHOD_NAMES, isPayMethod, type RegistrationMethod } from './domain/registrations.js';

const PATHS = {
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/>',
  alert: '<path d="M12 4 2.8 20h18.4L12 4Z"/><path d="M12 10v4.5M12 17.4v.1"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  upload: '<path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14"/>',
  download: '<path d="M12 5v11M7.5 11.5 12 16l4.5-4.5M5 19h14"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17 5-4.5 3.5 3 2.5-2 3.5 3"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M15 9V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  home: '<path d="M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z"/>',
  card: '<rect x="3.5" y="6" width="17" height="12.5" rx="1.5"/><path d="M3.5 10.5h17M7 15h4"/>',
  user: '<circle cx="12" cy="8.5" r="3.7"/><path d="M4.5 20c.8-4 3.7-5.8 7.5-5.8s6.7 1.8 7.5 5.8"/>',
  sliders: '<path d="M4 7h8M20 7h-2M4 17h2M20 17h-8"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>',
  exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5M11 8.5v5M8.5 11h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7L12 17"/>',
  left: '<path d="M14.5 6 8.5 12l6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  cash: '<rect x="3.5" y="7" width="17" height="10.5" rx="1.5"/><circle cx="12" cy="12.2" r="2.5"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** A decorative line icon in the color of its text (class `mi`). */
export const Icon: FC<{ name: IconName; size?: number }> = ({ name, size = 18 }) => (
  <svg class="mi" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {raw(PATHS[name])}
  </svg>
);

export const MethodIcon: FC<{ method: RegistrationMethod; size?: number }> = ({ method, size = 20 }) =>
  isPayMethod(method) ? <img class="pay-ico" src={assetUrl(`img/pay/${method}.${method === 'iban' ? 'svg' : 'webp'}`)} alt="" width={size} height={size} /> : null;

/** Icon and name of a payment method, for lists and tables. */
export const MethodTag: FC<{ method: RegistrationMethod; size?: number }> = ({ method, size }) => (
  <span class="pay-tag">
    <MethodIcon method={method} size={size} />
    {METHOD_NAMES[method]}
  </span>
);
