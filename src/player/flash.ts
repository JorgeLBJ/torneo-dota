import { flashFor } from '../flash.js';

export type { Flash } from '../flash.js';
export const { setFlash, takeFlash } = flashFor('/cuenta');
