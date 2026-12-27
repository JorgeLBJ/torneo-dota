import { readFileSync } from 'node:fs';
import { PUBLIC_DIR } from '../assets.js';
import type { MailAttachment } from './mailer.js';

/** As in the player's panel: `ok` it went well, `wait` nothing to do yet, `bad` the player has to act, or it ended. */
export type Tone = 'ok' | 'wait' | 'bad';

/** What a message says. The plain text and the page are both written from it, so they always say the same. */
export interface Letter {
  /** Headline of the page; in the plain text the subject does that job. */
  title: string;
  /** Six digits, large and alone. */
  code?: string;
  /** State of what the message is about. */
  stamp?: { label: string; tone: Tone };
  greeting?: string;
  lines: string[];
  /** Words of the organizer, set apart from ours. */
  quote?: { label: string; text: string };
  after?: string[];
  facts?: [label: string, value: string][];
  action?: { label: string; url: string };
  small?: string;
}

const HEADER_CID = 'cabecera@torneos-dota';

/**
 * The picture on top travels inside the message: it shows even when the server is down or nobody can reach it, and
 * opening the message asks nothing from anywhere. Read at start, so a missing file stops the server and not the codes.
 * `npm run render:mail` draws it again.
 */
export const HEADER: MailAttachment = {
  filename: 'torneos-dota.jpg',
  content: readFileSync(`${PUBLIC_DIR}/img/mail-head.jpg`),
  contentType: 'image/jpeg',
  contentDisposition: 'inline',
  cid: HEADER_CID,
};

// The colours of public/site.css, without transparencies: some mail programs drop them.
const C = { bg: '#07080a', card: '#0f1114', line: '#3b3427', fg: '#e8e4dc', muted: '#a8a49c', gold: '#c8aa6e', goldHi: '#f0dcaa', ink: '#171207' };
const TONES: Record<Tone, string> = { ok: '#8fd86f', wait: C.goldHi, bad: '#ff8f7c' };
const SANS = 'Arial,Helvetica,sans-serif';
const SERIF = "Georgia,'Times New Roman',serif";
const WIDTH = 560;
/** A nickname or a reason may be one word without spaces. */
const WRAP = 'word-break:break-word;overflow-wrap:anywhere';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const multiline = (text: string): string => escape(text).replace(/\r?\n/g, '<br>');

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
/** One row of the card. Every block is a cell with its own colours: mail programs do not agree on much more than that. */
const row = (padding: string, content: string, style = ''): string => `<tr><td bgcolor="${C.card}" style="padding:${padding};background-color:${C.card};${style}">${content}</td></tr>`;
const paragraph = (text: string): string => `<p style="margin:0 0 14px;font:16px/1.55 ${SANS};color:${C.fg};${WRAP}">${multiline(text)}</p>`;

const stampHtml = ({ label, tone }: NonNullable<Letter['stamp']>): string =>
  `<table ${TABLE}><tr><td data-stamp style="padding:7px 14px;border:3px double ${TONES[tone]};font:bold 14px/1.2 ${SANS};color:${TONES[tone]}">${escape(label)}</td></tr></table>`;

/** The space after the last digit is made up for on the left, so the code sits in the middle. */
const codeHtml = (code: string): string =>
  `<table ${TABLE} width="100%"><tr><td align="center" bgcolor="${C.bg}" style="padding:22px 8px 22px 16px;background-color:${C.bg};border:1px solid ${C.gold};font:bold 42px/1.1 ${SANS};letter-spacing:8px;color:${C.goldHi}">${escape(code)}</td></tr></table>`;

const quoteHtml = ({ label, text }: NonNullable<Letter['quote']>, tone: Tone): string =>
  `<table ${TABLE} width="100%" style="table-layout:fixed"><tr><td bgcolor="${C.bg}" style="padding:14px 18px;background-color:${C.bg};border-left:3px solid ${TONES[tone]}"><p style="margin:0 0 4px;font:14px/1.4 ${SANS};color:${C.muted}">${escape(label)}</p><p style="margin:0;font:bold 16px/1.5 ${SANS};color:${C.fg};${WRAP}">${multiline(text)}</p></td></tr></table>`;

const factsHtml = (facts: NonNullable<Letter['facts']>): string =>
  `<table ${TABLE} width="100%" style="table-layout:fixed">${facts
    .map(([label, value]) => `<tr><td width="110" valign="top" style="padding:5px 12px 5px 0;font:15px/1.4 ${SANS};color:${C.muted}">${escape(label)}</td><td valign="top" style="padding:5px 0;font:bold 15px/1.4 ${SANS};color:${C.fg};${WRAP}">${escape(value)}</td></tr>`)
    .join('')}</table>`;

/** Outlook on Windows only takes padding from cells, hence the `mso` one. */
const buttonHtml = ({ label, url }: NonNullable<Letter['action']>): string =>
  `<table ${TABLE}><tr><td align="center" bgcolor="${C.gold}" style="background-color:${C.gold};mso-padding-alt:15px 28px"><a href="${escape(url)}" style="display:inline-block;padding:15px 28px;font:bold 16px/1.2 ${SANS};color:${C.ink};text-decoration:none">${escape(label)}</a></td></tr></table>`;

/**
 * A page for mail programs: tables, colours on every cell, no style sheet they could drop. The ticket of the player's
 * panel is the model: picture, stamp and tournament above, what the payment was below the tear line.
 */
export function renderHtml(subject: string, letter: Letter): string {
  const { title, code, stamp, greeting, lines, quote, after = [], facts, action, small } = letter;
  // What goes under the tear line, each in its own row: the space between them must not depend on margins.
  const below = [facts && factsHtml(facts), action && buttonHtml(action), small && `<p style="margin:0;font:14px/1.55 ${SANS};color:${C.muted}">${multiline(small)}</p>`].filter((part) => part !== undefined);
  const card = [
    `<tr><td bgcolor="${C.bg}" style="background-color:${C.bg};border-bottom:2px solid ${C.gold};font:bold 26px/1.2 ${SERIF};color:${C.goldHi}"><img src="cid:${HEADER_CID}" width="${WIDTH}" alt="Torneos Dota" style="display:block;width:100%;height:auto;border:0"></td></tr>`,
    row('28px 28px 0', `${stamp ? `${stampHtml(stamp)}<div style="height:16px;line-height:16px;font-size:16px">&nbsp;</div>` : ''}<h1 style="margin:0 0 16px;font:bold 28px/1.2 ${SERIF};color:${C.fg};${WRAP}">${escape(title)}</h1>`),
    code ? row('4px 28px 20px', codeHtml(code)) : '',
    row('0 28px 0', [...(greeting ? [greeting] : []), ...lines].map(paragraph).join('')),
    quote ? row('4px 28px 18px', quoteHtml(quote, stamp?.tone ?? 'wait')) : '',
    after.length ? row('0 28px 0', after.map(paragraph).join('')) : '',
    below.length ? row('10px 28px 0', `<table ${TABLE} width="100%"><tr><td style="border-top:2px dashed ${C.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table>`) : '',
    ...below.map((part, i) => row(`${i === 0 ? 16 : 18}px 28px ${i === below.length - 1 ? 28 : 0}px`, part)),
  ].join('');
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background-color:${C.bg}">
<div data-preview style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.bg}">${escape(preview(letter))}</div>
<table ${TABLE} width="100%" bgcolor="${C.bg}" style="background-color:${C.bg}"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table ${TABLE} width="${WIDTH}"><tr><td><![endif]-->
<table ${TABLE} width="100%" style="table-layout:fixed;max-width:${WIDTH}px;border:1px solid ${C.line};text-align:left">${card}</table>
<!--[if mso]></td></tr></table><![endif]-->
<p style="margin:16px 0 0;font:14px/1.4 ${SANS};color:${C.muted}">Torneos Dota</p>
</td></tr></table>
</body></html>`;
}

/** The line a mailbox shows beside the subject: what happened, not the greeting. */
const preview = ({ lines, quote }: Letter): string => (quote ? `${quote.label}: ${quote.text}` : lines.join(' '));

export function renderText({ code, greeting, lines, quote, after = [], facts = [], action, small }: Letter): string {
  // The page shows the code by itself; here a sentence introduces it.
  const said = code ? [`Tu código es ${code}. ${lines[0]}`, ...lines.slice(1)] : lines;
  const parts = [...(greeting ? [greeting] : []), ...said, ...(quote ? [`${quote.label}: ${quote.text}`] : []), ...after, ...facts.map(([label, value]) => `${label}: ${value}`)];
  if (action) parts.push(`${action.label}: ${action.url}`);
  if (small) parts.push(small);
  return [...parts, 'Torneos Dota'].join('\n\n');
}
