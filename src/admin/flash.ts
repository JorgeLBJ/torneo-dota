import { flashFor } from '../flash.js';

export type { Flash, FlashKind } from '../flash.js';
export const { setFlash, takeFlash } = flashFor('/admin');
