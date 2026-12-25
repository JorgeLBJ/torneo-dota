/* Shared data and chrome of the mockups: every page reads the same players, payments and numbers from here. */
(() => {
  'use strict';

  // ---------- Pages (the index and the toolbar read this list) ----------
  // kind: nueva | cambia | propuesta (a view the user did not ask for)
  const PAGES = [
    { n: '01', file: '01-publico-inscripciones.html', title: 'Página pública', who: 'jugador', kind: 'cambia', states: { abiertas: 'Abiertas', ultimos: 'Últimos cupos', completo: 'Cupos completos', cerradas: 'Cerradas', dentro: 'Ya entró', revision: 'Ya entró, en revisión', correccion: 'Ya entró, con corrección', inscrito: 'Ya entró, inscrito', juego: 'Torneo sin inscripciones', sintorneo: 'Sin torneo publicado' } },
    { n: '02', file: '02-registro.html', title: 'Crear cuenta', who: 'jugador', kind: 'nueva', states: { formulario: 'Formulario', errores: 'Con errores', existe: 'Ya existe tu ID de Dota', sindota: 'Dota no responde', codigo: 'Código del correo', codigomal: 'Código incorrecto', lista: 'Cuenta creada' } },
    { n: '03', file: '03-entrar.html', title: 'Entrar', who: 'jugador', kind: 'nueva', states: { entrar: 'Entrar', pregunta: '¿Ya tienes cuenta?', jugador: 'Entra un jugador', administrador: 'Entra un administrador', error: 'Datos incorrectos', olvide: 'Olvidé mi contraseña', sinverificar: 'Correo sin verificar', bloqueada: 'Demasiados intentos' } },
    { n: '04', file: '04-activar-cuenta.html', title: 'Activar cuenta o nueva contraseña', who: 'jugador', kind: 'propuesta', states: { activar: 'Activar (invitado)', codigo: 'Código del correo', restablecer: 'Nueva contraseña', vencido: 'Enlace vencido' } },
    { n: '05', file: '05-mi-panel.html', title: 'Mi panel', who: 'jugador', kind: 'nueva', states: { sin: 'Sin inscribirse', revision: 'En revisión', observado: 'Necesita corrección', confirmado: 'Inscrito', porcorroborar: 'Inscrito, por corroborar', rechazado: 'Pago rechazado', anulado: 'Inscripción anulada', vacio: 'Sin torneos abiertos', organiza: 'También es administrador' } },
    { n: '06', file: '06-inscribirme.html', title: 'Inscribirme y pagar', who: 'jugador', kind: 'nueva', states: { pagar: 'Elegir medio y pagar', adjunta: 'Captura adjunta', error: 'Archivo no válido', enviado: 'Enviado', gratis: 'Torneo sin costo', completo: 'Cupos completos', cerradas: 'Inscripciones cerradas' } },
    { n: '07', file: '07-mi-inscripcion.html', title: 'Mi inscripción', who: 'jugador', kind: 'nueva', states: { revision: 'En revisión', observado: 'Necesita corrección', confirmado: 'Inscrito', rechazado: 'Pago rechazado', anulado: 'Anulada' } },
    { n: '08', file: '08-mis-pagos.html', title: 'Mis pagos', who: 'jugador', kind: 'propuesta', states: { lista: 'Con historial', vacio: 'Sin pagos' } },
    { n: '09', file: '09-mi-ficha.html', title: 'Mi ficha', who: 'jugador', kind: 'nueva', states: { completa: 'Corroborada', pendiente: 'Por corroborar', correo: 'Cambiar correo' } },
    { n: '10', file: '10-pagos.html', title: 'Bandeja de pagos', who: 'admin', kind: 'nueva', states: { revisar: 'Por revisar', observados: 'Observados', confirmados: 'Confirmados', anulados: 'Anulados', nuevo: 'Llega un pago', vacia: 'Al día' } },
    { n: '11', file: '11-revisar-pago.html', title: 'Revisar un pago', who: 'admin', kind: 'nueva', states: { normal: 'Todo coincide', repetida: 'Operación repetida', porcorroborar: 'MMR no coincide y monto menor', confirmar: 'Recién confirmado', observar: 'Pedir corrección', observado: 'Ya observado', sincupo: 'Sin cupos libres', gratis: 'Torneo sin costo', anular: 'Anular inscripción' } },
    { n: '12', file: '12-inscribir-manual.html', title: 'Inscribir a mano', who: 'admin', kind: 'propuesta', states: { efectivo: 'Pago fuera de la web', exonerado: 'Exonerado' } },
    { n: '13', file: '13-medios-de-pago.html', title: 'Medios de pago', who: 'admin', kind: 'nueva', states: { lista: 'Configurados', falta: 'Falta Bizum', error: 'Con errores', historial: 'Historial de cambios' } },
    { n: '14', file: '14-jugadores.html', title: 'Jugadores (antes Bolsa)', who: 'admin', kind: 'cambia', states: { todos: 'Todos', porcorroborar: 'Por corroborar', revisar: 'MMR por revisar', sincuenta: 'Sin cuenta', invitar: 'Invitar' } },
    { n: '15', file: '15-jugador-ficha.html', title: 'Ficha del jugador', who: 'admin', kind: 'cambia', states: { completa: 'Corroborado', nueva: 'Cuenta nueva por corroborar', consultada: 'Consultado en Dota', sincuenta: 'Sin cuenta', correo: 'Cambiar correo', bloqueada: 'Cuenta bloqueada' } },
    { n: '16', file: '16-unir-cuentas.html', title: 'Unir cuenta con jugador existente', who: 'admin', kind: 'propuesta', states: { comparar: 'Comparar', unidas: 'Unidas' } },
    { n: '17', file: '17-torneos.html', title: 'Torneos', who: 'admin', kind: 'cambia', states: { lista: 'Lista', crear: 'Crear torneo' } },
    { n: '18', file: '18-configuracion.html', title: 'Configuración del torneo', who: 'admin', kind: 'cambia', states: { abiertas: 'Inscripciones abiertas', cerradas: 'Cerradas', gratis: 'Sin costo' } },
    { n: '19', file: '19-inscritos.html', title: 'Inscritos del torneo', who: 'admin', kind: 'nueva', states: { inscritos: 'Inscritos', pendientes: 'Pendientes', porcorroborar: 'MMR por corroborar', vacio: 'Sin inscritos' } },
    { n: '20', file: '20-previa.html', title: 'Previa con inscritos cargados', who: 'admin', kind: 'cambia', states: { cargados: 'Cargados solos', llega: 'Entra un inscrito', excluir: 'Dejar fuera', porcorroborar: 'MMR por corroborar', vacia: 'Sin inscritos' } },
    { n: '21', file: '21-equipos.html', title: 'Equipos con inscritos', who: 'admin', kind: 'cambia', states: { armando: 'Armando equipos', elegir: 'Elegir jugadores', asignados: 'Todos con equipo', porcorroborar: 'MMR por corroborar' } },
    { n: '22', file: '22-administradores.html', title: 'Administradores (antes Usuarios)', who: 'admin', kind: 'cambia', states: {} },
  ];

  // ---------- Tournaments ----------
  const T1 = {
    id: 2, key: 'previa', name: 'Relámpago Enero 2027', slug: 'relampago-enero-2027', format: 'Previa + Doble eliminación', active: true,
    fee: 30, seats: 30, teams: 6, confirmed: 22, review: 5, observed: 2, cancelled: 1, exempt: 1, collected: 'S/ 360.00 + 72.00 €', feeEur: 8,
    closes: 'domingo 10 de enero, 23:59', closesShort: '10 ene, 23:59', draft: 'jueves 14 de enero, 20:00', plays: 'sábado 16 y domingo 17 de enero', playsShort: '16 y 17 ene',
  };
  const T2 = {
    id: 3, key: 'liga', name: 'Liga de Verano 2027', slug: 'liga-verano-2027', format: 'Liga + Playoffs', active: false,
    fee: 40, seats: 35, teams: 7, confirmed: 28, review: 0, observed: 0, cancelled: 0, exempt: 0, collected: 'S/ 680.00 + 110.00 €', feeEur: 10,
    closes: 'domingo 31 de enero, 23:59', closesShort: '31 ene, 23:59', plays: 'del 6 al 28 de febrero', playsShort: '6 al 28 feb',
  };
  // Same rosters as the league: the Equipos screen is one and the same for both formats.
  const T3 = { ...T2, id: 4, key: 'doble', name: 'Copa Marzo 2027', slug: 'copa-marzo-2027', format: 'Doble eliminación', plays: 'sábado 6 y domingo 7 de marzo', playsShort: '6 y 7 mar', closes: 'domingo 28 de febrero, 23:59', closesShort: '28 feb, 23:59' };
  const T0 = { id: 1, key: 'liga', name: 'Torneo All vs All · Oct 2026', slug: 'torneo-oct-2026', format: 'Liga + Playoffs', active: false, fee: null, seats: 35, teams: 7, confirmed: 0, archived: false };

  // ---------- Payment methods ----------
  // One account per method, used by every tournament. Numbers and holders are invented.
  const METHODS = [
    { key: 'yape', name: 'Yape', place: 'Perú, en soles', holder: 'Marco Salas Ríos', fields: [{ id: 'numero', label: 'Número de Yape', value: '900 000 001' }], qr: { src: 'assets/qr-ejemplo.png', file: 'mi-qr-yape.png' }, on: true },
    { key: 'bcp', name: 'BCP', place: 'Perú, en soles', holder: 'Marco Salas Ríos', fields: [{ id: 'cuenta', label: 'Número de cuenta BCP', value: '000-00000000-0-00', when: 'Si pagas desde BCP' }, { id: 'cci', label: 'CCI', value: '002 000 000000000000 00', when: 'Si pagas desde otro banco' }], on: true },
    { key: 'bizum', name: 'Bizum', place: 'España, en euros', holder: 'Lucía Ferrer Mora', fields: [{ id: 'numero', label: 'Número de Bizum', value: '600 000 000' }], on: true },
    { key: 'iban', name: 'IBAN', place: 'Italia, Alemania y el resto de Europa, en euros', holder: 'Lucía Ferrer Mora', fields: [{ id: 'iban', label: 'IBAN', value: 'ES82 0000 0000 0000 0000 0000', when: 'Si pagas desde un banco de Europa' }], on: true },
  ];
  const methodOf = (key) => METHODS.find((m) => m.key === key);
  const methodName = (key) => (key === 'efectivo' ? 'Efectivo' : key === 'exonerado' ? 'Exonerado' : (methodOf(key) || {}).name || '—');
  const methodIcon = (key, size = 20) => (methodOf(key) ? `<img class="pay-ico" src="assets/${key}.${key === 'iban' ? 'svg' : 'webp'}" alt="" width="${size}" height="${size}">` : '');
  /** Icon and name, for lists and tables. */
  const methodTag = (key, size = 20) => `<span class="pay-tag">${methodIcon(key, size)}${methodName(key)}</span>`;
  // Bizum and bank transfers from Europe are paid in euros; everything else, cash included, in soles.
  const isEuro = (key) => key === 'bizum' || key === 'iban';
  /** Where the admin looks for the money. */
  const accountOf = (key) => (key === 'bcp' || key === 'iban' ? `tu cuenta ${methodName(key)}` : `tu ${methodName(key)}`);
  const money = (key, n) => (isEuro(key) ? `${n.toFixed(2)} €` : `S/ ${n.toFixed(2)}`);
  const coin = (key) => (isEuro(key) ? '€' : 'S/');
  const feeOf = (t, key) => (isEuro(key) ? t.feeEur : t.fee);

  // ---------- Players: name | region | mmr | roles | user | account | T1 state | method | operation | amount | sent | decided ----------
  const RAW = `
Bg|EU|6971|4||sin|confirmado|efectivo||30||20 dic 2026, 19:10
Cristiano|PE|6500||cristiano|con|confirmado|yape|01270118|30|18 dic 2026, 13:02|18 dic 2026, 20:15
Gremory|PE|6470|2|gremory|con|confirmado|yape|01270344|30|18 dic 2026, 15:40|18 dic 2026, 20:16
Idl|EU|6349||idl|con|confirmado|bizum|6261044217|8|18 dic 2026, 17:21|18 dic 2026, 20:18
Dr Constructor|PE|6283|2|drconstructor|con|confirmado|yape|01271450|30|18 dic 2026, 19:55|18 dic 2026, 20:20
Watsubro|EU|5953||watsubro|con|confirmado|bizum|6237712008|8|19 dic 2026, 08:30|19 dic 2026, 11:05
Omi|EU|5707||omi|con|confirmado|iban|6215508329|8|19 dic 2026, 09:12|19 dic 2026, 11:06
Tradeo|PE|5620|1,2,3|tradeo|con|confirmado|yape|01273901|30|19 dic 2026, 12:47|19 dic 2026, 21:30
Phirulays|EU|5620|4,5|phirulays|con|confirmado|bizum|6292081734|8|19 dic 2026, 14:03|19 dic 2026, 21:31
Narumi|EU|5619|||sin|confirmado|exonerado||0||20 dic 2026, 19:12
Vonn|EU|5260|2,3,4|vonn|con|confirmado|bizum|6246630920|8|20 dic 2026, 10:22|20 dic 2026, 19:14
Neytan|EU|5260|2,1|neytan|con|confirmado|bizum|6279145081|8|20 dic 2026, 11:58|20 dic 2026, 19:15
Elfo|PE|5100|4|elfo|con|confirmado|bcp|00418822|30|20 dic 2026, 16:40|20 dic 2026, 19:17
taiga|EU|5100|4,5,3|taiga|con|confirmado|iban|6223870658|8|20 dic 2026, 18:05|20 dic 2026, 19:18
Tester|PE|4940|4,5|tester|con|confirmado|yape|01279560|30|21 dic 2026, 09:14|21 dic 2026, 12:40
Zendo|PE|4940|1|zendo|con|confirmado|yape|01279871|30|21 dic 2026, 10:33|21 dic 2026, 12:41
Dark chala|PE|4780|2,4,5|darkchala|con|confirmado|yape|01280233|30|21 dic 2026, 11:20|21 dic 2026, 12:43
Kris|PE|4619|1|kris|con|confirmado|yape|01284417|30|21 dic 2026, 20:48|21 dic 2026, 22:10
iKeizy|PE|4450|4,5,1|ikeizy|con|confirmado|yape|01285520|30|22 dic 2026, 12:09|22 dic 2026, 13:30
SilentHex|PE|4150|2,4,5|silenthex|con|confirmado|bcp|00420137|30|22 dic 2026, 13:01|22 dic 2026, 13:32
Mythiseh|EU|4150|2,1,4|mythiseh|con|confirmado|bizum|6254821353|8|22 dic 2026, 13:15|22 dic 2026, 13:34
Hunter|EU|4000|1,4,3|hunter|con|confirmado|bizum|6281509245|8|22 dic 2026, 15:44|22 dic 2026, 16:02
Zippo|EU|3849|2,4|zippo|con|revision|iban|6282190408|8|22 dic 2026, 18:40|
Kairos|EU|3849|4,5|kairos|con|revision|bizum||8|23 dic 2026, 09:12|
Lokito|PE|3680|4,5|lokito|con|revision|yape|01284417|30|23 dic 2026, 21:05|
Nayra|PE|4310||nayra|con|revision|yape|01289044|30|24 dic 2026, 10:30|
Rexo|PE|3900||rexo|con|revision|yape|01290833|20|24 dic 2026, 12:48|
Shanks|PE|3230|4,5,3|shanks|con|observado|yape|012|30|21 dic 2026, 22:36|22 dic 2026, 13:36
Jomakato|US|3380|3,4,5|jomakato|con|observado|yape|01282914|30|22 dic 2026, 07:50|22 dic 2026, 16:05
Pimba|PE|3079|2,4,5|pimba|con|anulado|yape|01279002|30|20 dic 2026, 21:19|23 dic 2026, 10:00
Papuchini|EU|2760|2,1||invitado|sin|||||
Sumico|PE|5619|||sin|sin|||||
Toby Q|PE|2480||tobyq|con|sin|||||
SumicoPE|PE|5400||sumicope|con|sin|||||`;
  const NOTES = {
    Shanks: 'La captura está cortada: no se ve el número de operación completo.',
    Jomakato: 'No encuentro el abono en la cuenta. Revisa que el envío se haya completado.',
    Pimba: 'No podrá jugar en esas fechas. Se le devolvieron S/ 30.00.',
    Narumi: 'Exonerado: ganador del torneo anterior.',
    Bg: 'Pagó en efectivo.',
  };
  // New accounts: their Dota ID and MMR are what they wrote when registering, still to be checked by an admin.
  const UNCHECKED = ['Nayra', 'Rexo', 'Toby Q', 'SumicoPE'];
  const players = RAW.trim().split('\n').map((line, i) => {
    const [name, region, mmr, roles, user, account, state, method, op, amount, sent, decided] = line.split('|');
    const id = i + 1;
    return {
      id, name, region, mmr: mmr ? Number(mmr) : null, roles: roles ? roles.split(',').map(Number) : [], user: user || null, account,
      // Invented addresses. The email is the login and is private: only the player and the admins see it.
      email: account === 'con' ? `${user}@correo.example` : null,
      dotaId: account === 'con' ? 100000000 + id * 137 : null,
      // The admin already checked this Dota ID and this MMR against Dota.
      checked: account === 'con' && !UNCHECKED.includes(name),
      state, method: method || null, op: op || null, amount: amount === '' ? null : Number(amount), sent: sent || null, decided: decided || null,
      note: NOTES[name] || null,
    };
  });
  const byName = (name) => players.find((p) => p.name === name);
  const inState = (state) => players.filter((p) => p.state === state);
  const amountText = (p) => (p.method === 'exonerado' ? 'Exonerado' : p.amount === null ? '—' : money(p.method, p.amount));

  // Teams of the league (T2): five complete or almost, two empty, four confirmed players without a team.
  const T2_TEAMS = [
    { code: 'A', name: 'Equipo A', players: ['Bg', 'Vonn', 'Tradeo', 'Kairos', 'Lokito'] },
    { code: 'B', name: 'Equipo B', players: ['Cristiano', 'Elfo', 'Kris', 'SilentHex', 'Shanks'] },
    { code: 'C', name: 'Equipo C', players: ['Gremory', 'Phirulays', 'Zendo', 'Hunter', 'Pimba'] },
    { code: 'D', name: 'Equipo D', players: ['Idl', 'taiga', 'iKeizy', 'Zippo', 'Dark chala'] },
    { code: 'E', name: 'Equipo E', players: ['Dr Constructor', 'Neytan', 'Mythiseh', 'Tester'] },
    { code: 'F', name: 'Equipo F', players: [] },
    { code: 'G', name: 'Equipo G', players: [] },
  ];
  const T2_FREE = ['Watsubro', 'Omi', 'Narumi', 'Jomakato'];
  T2.teamsList = T2_TEAMS;
  T2.free = T2_FREE;
  T3.teamsList = T2_TEAMS;
  T3.free = T2_FREE;
  // The organizer's contact, set in Medios de pago. Sample number, left out of the link so nobody writes to a stranger.
  const ORG = { phone: '+51 900 000 001', wa: (text) => `https://wa.me/?text=${encodeURIComponent(text)}` };
  // Written in Configuración, read by the player in the payment step.
  const MESSAGE = 'Sube la captura completa, donde se vean el monto y el número de operación. Tu cupo queda reservado cuando confirmemos el pago.';
  // ?t=liga or ?t=doble opens a tournament page for another tournament.
  const asked = new URLSearchParams(location.search).get('t');
  if (['previa', 'liga', 'doble'].includes(asked) && document.body.dataset.surface === 'admin') document.body.dataset.tournament = asked;
  const T = { previa: T1, liga: T2, doble: T3 }[document.body.dataset.tournament] || T1;

  // ---------- Medals (same cut table as the app) ----------
  const MEDALS = [['Heraldo', [0, 151, 301, 451, 601]], ['Guardián', [770, 921, 1071, 1221, 1371]], ['Cruzado', [1540, 1691, 1841, 1991, 2141]], ['Arconte', [2310, 2461, 2611, 2761, 2911]], ['Leyenda', [3080, 3231, 3381, 3531, 3681]], ['Ancestral', [3850, 4001, 4151, 4301, 4451]], ['Divino', [4620, 4781, 4941, 5101, 5261]], ['Inmortal', [5620]]];
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
  function medal(mmr) {
    if (mmr === null || mmr === undefined || mmr === '') return null;
    let found = null;
    MEDALS.forEach(([name, cuts], t) => cuts.forEach((cut, s) => {
      if (cut <= mmr) found = { tier: t + 1, star: name === 'Inmortal' ? 0 : s + 1, label: name === 'Inmortal' ? name : `${name} ${ROMAN[s + 1]}` };
    }));
    return found;
  }
  const RANKS = '../../public/ranks/';
  /** Admin badge: the app's own classes. */
  function medalBadge(mmr) {
    const m = medal(mmr);
    if (!m) return '<span class="pool-rank empty">Sin medalla</span>';
    return `<span class="pool-rank${m.tier > 6 ? ' hi' : ''}${m.tier === 8 ? ' top' : ''}"><img class="pool-rank-medal" src="${RANKS}rank-${m.tier}.png" alt="" width="34" height="34"><span class="pool-rank-text"><b>${m.label}</b>${m.star ? `<img class="pool-rank-stars" src="${RANKS}stars-${m.star}.png" alt="${m.star} de 5 estrellas">` : ''}</span></span>`;
  }
  const ROLES = { 1: ['HC', 'Hard Carry'], 2: ['MID', 'Mid'], 3: ['OFF', 'Off Lane'], 4: ['S4', 'Support 4'], 5: ['S5', 'Support 5'] };
  const roleTags = (roles) => (roles.length ? roles.map((r) => `<span class="pool-role" title="${ROLES[r][1]}">${ROLES[r][0]}</span>`).join('') : '<span class="muted">—</span>');
  const flag = (code) => (code ? `<span class="pool-flag">${code}</span>` : '<span class="pool-flag none">—</span>');
  const num = (n) => (n === null || n === undefined ? '—' : n.toLocaleString('es-PE'));
  const STATES = { sin: ['No inscrito', ''], revision: ['Por revisar', 'next'], observado: ['Observado', 'off'], confirmado: ['Inscrito', 'ok'], anulado: ['Anulado', ''] };
  const pill = (state) => `<span class="pill ${STATES[state][1]}">${STATES[state][0]}</span>`;
  const ACCOUNTS = { con: ['Con cuenta', 'on'], invitado: ['Invitado', 'wait'], sin: ['Sin cuenta', 'none'] };
  // What «Consultar» answers for each new account: the nickname in Dota and an MMR that only serves to draw its medal.
  const LOOKUP = { Nayra: { nick: 'Nayra', rank: 4310 }, Rexo: { nick: 'Rexo', rank: 3231 }, 'Toby Q': { nick: 'Toby Q', rank: 2480 }, SumicoPE: { nick: 'SumicoPE', rank: 5619 },
    // Checked long ago; their medal has moved since.
    iKeizy: { nick: 'iKeizy', rank: 4620 }, Tester: { nick: 'Tester', rank: 5101 }, Shanks: { nick: 'shanks', rank: 2761 } };
  const lookup = (p) => LOOKUP[p.name] || { nick: p.name, rank: p.mmr };
  // Since when each of those MMRs has been the same.
  const MMR_SINCE = { iKeizy: '4 oct 2026', Tester: '9 oct 2026', Shanks: '2 nov 2026' };
  /** Stars between the medal Dota shows and the one that belongs to an MMR. Dota never publishes the MMR itself. */
  const starsApart = (mmr, rank) => { const at = (n) => { const m = medal(n); return m.tier * 5 + (m.star || 1); }; return at(rank) - at(mmr); };
  /** Takes the field as typed: 0 is an MMR, an empty field is not. */
  function matchNote(typed, rank) {
    if (typed === null || typed === '') return '';
    const mmr = Number(typed);
    const n = starsApart(mmr, rank);
    if (Math.abs(n) > 1) return `<span class="match warn">${icon('alert', 15)} No coincide: con ${num(mmr)} MMR sería ${medal(mmr).label}.</span>`;
    return `<span class="match ok">${icon('check', 15)} ${n === 0 ? 'Coincide' : 'Casi coincide'} con ${num(mmr)} MMR.</span>`;
  }
  /** Whether the admin has checked the Dota ID and the MMR that the player wrote. */
  const checkTag = (p) => (p.checked ? '<span class="pill ok">Corroborado</span>' : p.account === 'con' ? '<span class="pill next">Por corroborar</span>' : '<span class="muted">—</span>');
  const accountTag = (p) => `<span class="acct ${ACCOUNTS[p.account][1]}">${ACCOUNTS[p.account][0]}</span>`;

  // ---------- Drawings ----------
  const PATHS = {
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/>',
    alert: '<path d="M12 4 2.8 20h18.4L12 4Z"/><path d="M12 10v4.5M12 17.4v.1"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    upload: '<path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14"/>', download: '<path d="M12 5v11M7.5 11.5 12 16l4.5-4.5M5 19h14"/>', image: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17 5-4.5 3.5 3 2.5-2 3.5 3"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M15 9V5.500A1.500 1.500 0 0 0 13.500 4h-8A1.500 1.500 0 0 0 4 5.500v8A1.500 1.500 0 0 0 5.500 15H9"/>', search: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
    home: '<path d="M4 11.500 12 5l8 6.500V20h-5.500v-5h-5v5H4z"/>', card: '<rect x="3.500" y="6" width="17" height="12.500" rx="1.500"/><path d="M3.500 10.500h17M7 15h4"/>', user: '<circle cx="12" cy="8.500" r="3.700"/><path d="M4.500 20c.8-4 3.700-5.800 7.500-5.800s6.700 1.800 7.500 5.800"/>',
    sliders: '<path d="M4 7h8M20 7h-2M4 17h2M20 17h-8"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/>',
    exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>', zoom: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500M11 8.500v5M8.500 11h5"/>', link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700L12 17"/>',
    left: '<path d="M14.500 6 8.500 12l6 6"/>', right: '<path d="m9.500 6 6 6-6 6"/>', cash: '<rect x="3.500" y="7" width="17" height="10.500" rx="1.500"/><circle cx="12" cy="12.200" r="2.500"/>',
  };
  const icon = (name, size = 18) => `<svg class="mi" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
  /** Sample receipt. opts: amount, op, name, date, method, blur, scale, thumb. */
  function proof(opts = {}) {
    const o = { amount: 'S/ 30.00', op: '01289044', to: METHODS[0].holder, date: '24 dic 2026, 10:28', method: 'Yape', ...opts };
    return `<div class="proof${o.thumb ? ' thumb' : ''}${o.blur ? ' blur' : ''}"${o.scale ? ` style="--u:${o.scale}"` : ''} role="img" aria-label="Captura de ejemplo: ${o.amount} para ${o.to}${o.op ? `, operación ${o.op}` : ''}"><div class="p-top"><span>${(o.date.split(', ')[1]) || '10:28'}</span><span>${o.method}</span></div><div class="p-card"><h4>Pago enviado</h4><div class="p-amt">${o.amount}</div><dl><div><dt>Para</dt><dd>${o.to}</dd></div><div><dt>Fecha</dt><dd>${o.date}</dd></div>${o.op ? `<div><dt>N.º de operación</dt><dd>${o.op}</dd></div>` : ''}</dl></div><div class="p-foot">Captura de ejemplo</div></div>`;
  }
  const proofFor = (p, extra = {}) => proof({ amount: amountText(p), op: p.op, date: p.sent, method: methodName(p.method), to: (methodOf(p.method) || {}).holder, blur: p.state === 'observado' && p.name === 'Shanks', ...extra });

  // ---------- Admin shell ----------
  function adminShell(main) {
    const active = document.body.dataset.active;
    const t = T;
    const page = (n) => PAGES.find((p) => p.n === n).file;
    const own = (n) => page(n) + (t.key === 'previa' ? '' : `?t=${t.key}`);
    const a = (key, label, href, badge = '', cls = '') => `<a href="${href}" class="${active === key ? 'on' : ''}"${active === key ? ' aria-current="page"' : ''}>${label}${badge === '' ? '' : `<span class="${cls}">${badge}</span>`}</a>`;
    const common = a('config', 'Configuración', own('18')) + a('inscritos', 'Inscritos', own('19'), `${t.confirmed}/${t.seats}`) + a('reglas', 'Reglas', '#') + a('banners', 'Banners', '#');
    const teams = a('equipos', 'Equipos', own('21'), t.teams);
    const sections = common + {
      previa: a('previa', 'Previa', page('20')),
      liga: teams + a('fixture', 'Fixture', '#') + a('resultados', 'Resultados', '#') + a('playoffs', 'Playoffs', '#'),
      doble: teams + a('playoffs', 'Llaves', '#'),
    }[t.key];
    const pending = document.body.dataset.pending ?? '5';
    const shell = document.createElement('div');
    shell.className = 'shell';
    shell.innerHTML = `<aside><div class="brand">Torneos <em>Admin</em></div>
      <nav class="side nav-top" aria-label="Pendientes">${a('pagos', 'Pagos', page('10'), pending === '0' ? '' : pending, 'hot')}</nav>
      <div class="tsel"><small>Torneo ${t.active ? '<span class="pill next">Activo</span>' : ''}</small><select aria-label="Torneo" data-tsel><option value="previa"${t.key === 'previa' ? ' selected' : ''}>● ${T1.name}</option><option value="liga"${t.key === 'liga' ? ' selected' : ''}>${T2.name}</option><option value="doble"${t.key === 'doble' ? ' selected' : ''}>${T3.name}</option><option value="nuevo">+ Nuevo torneo…</option></select></div>
      <nav class="side" aria-label="Secciones del torneo">${sections}</nav>
      <nav class="side" aria-label="General"><span class="navlbl">General</span>${a('jugadores', 'Jugadores', page('14'), players.length)}${a('torneos', 'Torneos', page('17'))}${a('medios', 'Medios de pago', page('13'))}${a('observadores', 'Observadores', '#')}${a('capturas', 'Capturas GSI', '#')}${a('administradores', 'Administradores', page('22'))}</nav>
      <a class="btn sm" href="${page('01')}">↗ Ver página pública</a>
      <div class="side-foot"><a class="btn sm change-pass" href="#" aria-label="Cambiar contraseña">${icon('lock', 16)}<span class="logout-text">Cambiar contraseña</span></a><form class="stack"><small class="muted">Sesión: admin</small><button class="btn logout" type="button" aria-label="Cerrar sesión">${icon('exit', 16)}<span class="logout-text">Cerrar sesión</span></button></form></div></aside>`;
    main.before(shell);
    shell.append(main);
    shell.querySelector('[data-tsel]').addEventListener('change', (e) => { location.href = { nuevo: `${page('17')}#crear`, previa: page('20'), liga: `${page('21')}?t=liga`, doble: `${page('21')}?t=doble` }[e.target.value]; });
  }

  // ---------- Player shell ----------
  function playerShell(main) {
    const active = document.body.dataset.active;
    const page = (n) => PAGES.find((p) => p.n === n).file;
    const items = [['panel', 'Inicio', '05', 'home'], ['pagos', 'Mis pagos', '08', 'card'], ['ficha', 'Mi ficha', '09', 'user']];
    const links = items.map(([key, label, n, ic]) => `<a href="${page(n)}"${active === key ? ' aria-current="page"' : ''}>${icon(ic, 20)}<span>${label}</span></a>`).join('');
    const bar = document.createElement('header');
    bar.className = 'pt-bar';
    bar.innerHTML = `<div class="pt-bar-in"><a class="pt-brand" href="${page('01')}">Torneos <em>Dota</em></a><nav class="pt-nav" aria-label="Tu cuenta">${links}<a class="pt-admin" href="${page('20')}" hidden${active === 'panel' ? ' data-new="Nuevo: ir a la administración"' : ''}>${icon('sliders', 20)}<span>Administración</span></a></nav><div class="pt-me"><span>Nayra</span><a href="${page('03')}" class="pt-out">${icon('exit', 17)}<span>Salir</span></a></div></div>`;
    main.before(bar);
    main.classList.add('pt-main');
    // The site as the player who is signed in finds it, and the administration for who has both sessions: 05 decides
    // it and the other pages of the bar remember it.
    const both = (value) => { try { if (value !== undefined) sessionStorage.setItem('mock-both', value); return sessionStorage.getItem('mock-both') === '1'; } catch { return value === '1'; } };
    document.addEventListener('mock:state', ({ detail }) => {
      const seen = { revision: 'revision', enviado: 'revision', observado: 'correccion', confirmado: 'inscrito', porcorroborar: 'inscrito', organiza: 'inscrito' }[detail] || 'dentro';
      bar.querySelector('.pt-brand').href = `${page('01')}#${seen}`;
      const admin = active === 'panel' ? both(detail === 'organiza' ? '1' : '0') : both();
      bar.querySelector('.pt-admin').hidden = !admin;
      bar.querySelector('.pt-nav a').href = `${page('05')}${admin ? '#organiza' : ''}`;
    });
  }

  /** ?torneo=1 (came to register) and ?sin=1 (no tournament takes registrations) follow the visitor from page to page. */
  function carry(href) {
    const kept = ['torneo', 'sin'].filter((key) => new URLSearchParams(location.search).has(key) && !href.includes(`${key}=1`)).map((key) => `${key}=1`).join('&');
    const [path, hash] = href.split('#');
    return kept ? `${path}${path.includes('?') ? '&' : '?'}${kept}${hash ? `#${hash}` : ''}` : href;
  }

  // ---------- States, dialogs, toolbar ----------
  const current = PAGES.find((p) => p.n === document.body.dataset.mock);
  const stateKeys = current ? Object.keys(current.states) : [];
  const stateFromHash = () => (stateKeys.includes(location.hash.slice(1)) ? location.hash.slice(1) : stateKeys[0]);
  let backdrop = null;
  function closeDialogs() { document.querySelectorAll('dialog.mk-open').forEach((d) => { d.classList.remove('mk-open'); d.close(); }); backdrop?.remove(); backdrop = null; }
  function openDialog(id) {
    const dialog = document.getElementById(id);
    if (!dialog) return;
    closeDialogs();
    backdrop = document.createElement('div');
    backdrop.className = 'mk-backdrop';
    document.body.append(backdrop);
    // show(), not showModal(): a modal dialog would make the mockup toolbar unreachable.
    dialog.show();
    dialog.classList.add('mk-open');
  }
  function applyState() {
    const state = stateFromHash();
    document.body.dataset.current = state || '';
    document.querySelectorAll('[data-state]').forEach((el) => { el.hidden = !el.dataset.state.split(' ').includes(state); });
    document.querySelectorAll('.mk-states button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.go === state)); if (b.dataset.go === state) b.parentElement.scrollLeft = b.offsetLeft - b.parentElement.offsetLeft - 8; });
    closeDialogs();
    const auto = [...document.querySelectorAll('dialog[data-open-on]')].find((d) => d.dataset.openOn.split(' ').includes(state));
    if (auto) openDialog(auto.id);
    document.dispatchEvent(new CustomEvent('mock:state', { detail: state }));
    const marks = document.querySelector('.mk-new');
    if (marks) marks.style.display = [...document.querySelectorAll('[data-new]')].some((el) => el.getClientRects().length) ? '' : 'none';
  }
  function toolbar() {
    if (!current) return;
    const i = PAGES.indexOf(current);
    const prev = PAGES[i - 1]; const next = PAGES[i + 1];
    const bar = document.createElement('div');
    bar.className = 'mk-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Controles del mockup');
    bar.innerHTML = `<a href="index.html">Índice</a><span class="mk-name">${current.n} ${current.title}</span><span class="mk-kind ${current.kind}">${{ nueva: 'Nueva', cambia: 'Cambia', propuesta: 'Propuesta' }[current.kind]}</span><div class="mk-states">${stateKeys.map((k) => `<button type="button" data-go="${k}">${current.states[k]}</button>`).join('')}</div>${document.querySelector('[data-new]') ? '<button type="button" class="mk-new" aria-pressed="false">Resaltar cambios</button>' : ''}<div class="mk-nav">${prev ? `<a href="${prev.file}" aria-label="Anterior: ${prev.title}">‹</a>` : ''}${next ? `<a href="${next.file}" aria-label="Siguiente: ${next.title}">›</a>` : ''}</div>`;
    document.body.append(bar);
    bar.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]');
      if (go) { history.replaceState(null, '', `#${go.dataset.go}`); applyState(); }
      const hl = e.target.closest('.mk-new');
      if (hl) hl.setAttribute('aria-pressed', String(document.documentElement.classList.toggle('show-new')));
    });
  }

  window.MOCK = { carry, PAGES, T, T0, T1, T2, T3, ORG, MESSAGE, METHODS, players, byName, inState, medal, medalBadge, starsApart, matchNote, MMR_SINCE, isEuro, accountOf, roleTags, flag, num, pill, accountTag, checkTag, lookup, amountText, methodName, icon, proof, proofFor, methodOf, methodIcon, methodTag, money, coin, feeOf, ROLES, STATES, openDialog, closeDialogs, page: (n) => PAGES.find((p) => p.n === n).file };

  /**
   * Sign-up checks shared by 02 and 04: every field is required. Writes one message under each wrong field, focuses the
   * first one and returns their ids. `known(id)` is true while the error already written in the page still applies.
   */
  MOCK.checkSignup = (form, known = () => false) => {
    const v = (id) => form.querySelector(`#${id}`).value.trim();
    const rules = {
      email: () => MOCK.RULES.mail(v('email')),
      dota: () => (!v('dota') ? 'Escribe tu ID de Dota. Sin él no puedes crear tu cuenta.' : /^\d+$/.test(v('dota')) ? '' : 'El ID de Dota solo lleva números. Cópialo sin letras.'),
      nick: () => (v('nick') || form.querySelector('#nick').closest('[hidden]') ? '' : 'Escribe tu apodo de Dota.'),
      mmr: () => (v('mmr') ? MOCK.RULES.mmr(v('mmr')) : 'Escribe tu MMR. Si todavía no tienes, escribe 0.'),
      pass: () => (form.querySelector('#pass').value.length >= 8 ? '' : 'Escribe una contraseña de 8 caracteres o más.'),
    };
    MOCK.clearSignup(form);
    const wrong = Object.keys(rules).filter((id) => form.querySelector(`#${id}`)).filter((id) => {
      const input = form.querySelector(`#${id}`); const box = input.closest('.pt-field');
      const written = box.querySelector('.err[data-state]'); const keep = Boolean(written && known(id));
      const message = keep ? '' : rules[id]();
      if (written) written.classList.toggle('done', !keep);
      box.classList.toggle('bad', keep || Boolean(message));
      input.setAttribute('aria-invalid', String(keep || Boolean(message)));
      if (message) {
        const err = document.createElement('span');
        err.className = 'err signup-err'; err.id = `${id}-live`; err.textContent = message;
        (input.closest('.pass-line') || input).after(err);
        input.setAttribute('aria-errormessage', err.id);
      }
      return keep || message;
    });
    if (wrong.length) form.querySelector(`#${wrong[0]}`).focus();
    return wrong;
  };
  MOCK.clearSignup = (form, id) => {
    form.querySelectorAll(id ? `#${id}-live` : '.signup-err').forEach((el) => el.remove());
    if (id) { const input = form.querySelector(`#${id}`); const box = input.closest('.pt-field'); box.classList.remove('bad'); box.querySelectorAll('.err[data-state]').forEach((el) => el.classList.add('done')); input.setAttribute('aria-invalid', 'false'); }
  };

  /**
   * The nickname and medal behind a Dota ID, so the player sees at once whether the number is theirs. The nickname
   * becomes the name in the tournament. The app already asks OpenDota for both; here the answer is always the sample one.
   */
  MOCK.dotaSays = (input, box, p, extra = '') => {
    const show = () => {
      const ok = /^\d{5,}$/.test(input.value.trim());
      box.hidden = !ok;
      box.innerHTML = ok ? `<span>Dota dice: <b>${p.name}</b></span><small>${extra}</small><small class="mk-sample">En este mockup siempre responde ${p.name}.</small>` : '';
    };
    input.addEventListener('input', show);
    return show;
  };
  /**
   * Who set the MMR. The player gives it once, when creating the account; until an admin corroborates it, the number
   * carries this mark on every admin screen, always with the same words. An MMR set by an admin has no mark.
   */
  MOCK.isOwnMmr = (p) => p.account === 'con' && !p.checked;
  MOCK.ownMmr = (p, text = 'Indicado al crear la cuenta') => (MOCK.isOwnMmr(p) ? `<small class="mmr-own">${text}</small>` : '');

  // Small forms: nothing goes on with a field empty or wrong. The message goes under the field and leaves when it is edited.
  MOCK.RULES = {
    mail: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? '' : 'Escribe un correo válido.'),
    code: (v) => (/^\d{6}$/.test(v.trim()) ? '' : 'Escribe los 6 dígitos del código.'),
    pass: (v) => (v.length >= 8 ? '' : 'Escribe una contraseña de 8 caracteres o más.'),
    amount: (v) => (/^\d+([.,]\d{1,2})?$/.test(v.trim()) && parseFloat(v.replace(',', '.')) > 0 ? '' : 'Escribe el monto que pagaste, en números.'),
    op: (v) => (/^\d+$/.test(v.trim()) ? '' : 'Escribe el número de operación de tu comprobante. Solo lleva números.'),
  };
  // Banks in Europe may print letters in the reference, or print none at all.
  MOCK.RULES.opEuro = (v) => (!v.trim() || /^(?=.*\d)[\w\s./-]+$/.test(v.trim()) ? '' : 'Copia el número como sale en tu comprobante, o deja el campo vacío.');
  // Same limits as the app (MMR_MAX in src/domain/pool.ts).
  MOCK.RULES.mmr = (v) => (String(v).trim() === '' ? 'Escribe el MMR. Si no tiene, pon 0.' : /^\d+$/.test(String(v).trim()) && Number(v) <= 20000 ? '' : 'El MMR debe ser un número entre 0 y 20,000.');
  /** Admin forms: the message goes under its own field and leaves when the field changes. */
  MOCK.markField = (input, message) => {
    const id = `${input.id || input.name}-msg`;
    document.getElementById(id)?.remove();
    input.setAttribute('aria-invalid', String(Boolean(message)));
    if (!message) { input.removeAttribute('aria-errormessage'); return; }
    const err = document.createElement('span');
    err.className = 'err-text'; err.id = id; err.textContent = message; err.style.display = 'block'; err.style.marginTop = '5px'; err.setAttribute('role', 'alert');
    (input.closest('.copyline, .row-inline, .mmr-line, .mmr-row') || input).after(err);
    input.setAttribute('aria-errormessage', id);
    input.addEventListener('input', () => MOCK.markField(input, ''), { once: true });
    input.focus();
  };
  MOCK.fieldError = (id, message) => {
    const input = document.getElementById(id);
    document.getElementById(`${id}-need`)?.remove();
    input.closest('.pt-field').classList.toggle('bad', Boolean(message));
    input.setAttribute('aria-invalid', String(Boolean(message)));
    if (!message) { input.removeAttribute('aria-errormessage'); return false; }
    const err = document.createElement('span');
    err.className = 'err need-err'; err.id = `${id}-need`; err.textContent = message;
    (input.closest('.pass-line') || input).after(err);
    input.setAttribute('aria-errormessage', err.id);
    return true;
  };
  MOCK.require = (rules) => {
    const wrong = Object.keys(rules).filter((id) => MOCK.fieldError(id, rules[id](document.getElementById(id).value)));
    if (wrong.length) document.getElementById(wrong[0]).focus();
    return !wrong.length;
  };
  document.addEventListener('input', (e) => { if (e.target.id && document.getElementById(`${e.target.id}-need`)) MOCK.fieldError(e.target.id, ''); });
  document.addEventListener('mock:state', () => document.querySelectorAll('.need-err').forEach((el) => MOCK.fieldError(el.id.replace(/-need$/, ''), '')));
  /** Who already signs in with this email. */
  MOCK.mailOwner = (address, ...except) => MOCK.players.find((p) => p.email && p.email === address.trim().toLowerCase() && !except.includes(p));
  MOCK.TAKEN = { mail: 'Ese correo ya tiene una cuenta.', dota: 'Ese ID de Dota ya está en otra cuenta. Revísalo o escribe al organizador.' };
  /** Who already has this Dota ID. Two players never share one. */
  MOCK.ownerOf = (dotaId, ...except) => MOCK.players.find((p) => p.dotaId && String(p.dotaId) === String(dotaId).trim() && !except.includes(p));

  // One password field that can be read, instead of typing it twice.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (!b) return;
    const input = document.getElementById(b.dataset.show);
    const on = input.type === 'password';
    input.type = on ? 'text' : 'password';
    b.textContent = on ? 'Ocultar' : 'Mostrar';
    b.setAttribute('aria-pressed', String(on));
  });

  /** Fills the declarative placeholders; call it again after rendering HTML that uses them. */
  MOCK.hydrate = (root = document) => {
    root.querySelectorAll('[data-method]:empty').forEach((el) => { el.innerHTML = methodTag(el.dataset.method, Number(el.dataset.size) || 20); });
    root.querySelectorAll('[data-icon]:empty').forEach((el) => { el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 18); });
    root.querySelectorAll('[data-medal]:empty').forEach((el) => { el.innerHTML = medalBadge(el.dataset.medal === '' ? null : Number(el.dataset.medal)); });
    root.querySelectorAll('[data-proof]:empty').forEach((el) => { const p = byName(el.dataset.proof); el.innerHTML = p ? proofFor(p, { scale: el.dataset.scale, thumb: el.hasAttribute('data-thumb') }) : proof({ scale: el.dataset.scale }); });
  };

  if (new URLSearchParams(location.search).has('clean')) document.documentElement.classList.add('clean');
  const main = document.querySelector('main');
  if (document.body.dataset.surface === 'admin' && main) adminShell(main);
  if (document.body.dataset.surface === 'player' && main) playerShell(main);
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]');
    if (open) { e.preventDefault(); openDialog(open.dataset.open); }
    if (e.target.closest('[data-close]')) { e.preventDefault(); closeDialogs(); }
    const go = e.target.closest('[data-goto]');
    if (go) { e.preventDefault(); history.replaceState(null, '', `#${go.dataset.goto}`); applyState(); scrollTo(0, 0); }
    if (e.target.closest('a[href="#"]')) e.preventDefault();
  });
  MOCK.closeDialogs = closeDialogs;
  document.addEventListener('submit', (e) => e.preventDefault());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDialogs(); });
  addEventListener('hashchange', applyState);
  // Page scripts run after this file, so the first state is applied once they have rendered.
  document.querySelectorAll('a[data-carry]').forEach((a) => a.setAttribute('href', carry(a.getAttribute('href'))));
  addEventListener('DOMContentLoaded', () => { MOCK.hydrate(); toolbar(); applyState(); });
})();
