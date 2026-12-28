# torneo-dota

Aplicación web ligera y multitorneo para ligas de Dota 2. Genera un fixture de todos contra todos, registra los resultados en un panel de administración y permite que los jugadores sigan **la tabla en vivo, los playoffs y la transmisión** en una página pública que se puede incrustar en Google Sites.

![Página pública: partidos](docs/screenshots/public-matches.png)

## Qué incluye

- **Generador de fixture**: todos contra todos a una o dos vueltas, para cualquier número de equipos, con un descanso por ronda cuando el número es impar. Ediciones manuales: mover partidos, agregar rondas o partidos y agregar un partido de desempate.
- **Resultados y posiciones**: los administradores registran el ganador y las kills/deaths; la tabla siempre se calcula a partir de los resultados (no se guardan puntos).
- **Playoffs**: clasifican los 4 primeros, semifinales 1.º vs 4.º y 2.º vs 3.º, final y campeón.
- **Series de varios juegos**: cada fase se juega al mejor de 1, 3 o 5 (por defecto: grupos 1, semifinales 3, final 5; se cambia en Reglas > Formato > «Partidas por partido»). Gana quien llegue primero a la mitad más uno; las kills y deaths del partido son la suma de sus juegos.
- **Importar un juego desde Dota**: en Resultados y Playoffs cada juego admite un Match ID de Dota. La app consulta OpenDota desde el servidor, autocompleta ganador, kills y deaths, y la web pública muestra «Ver detalle de la partida» con jugadores, héroes y estadísticas (ver «Partidas de Dota» más abajo).
- **Página pública en vivo** con estética de Dota 2 (interfaz en español): Partidos, En vivo, Posiciones, Playoffs, Reglas. Se actualiza sin recargar.
- **Pestaña de transmisión**: un enlace de Kick, Twitch o YouTube por torneo, incrustado en la página pública.
- **Varios torneos**: uno está *activo* y se muestra en `/`; además, cada torneo tiene su propia URL para el archivo histórico.
- **Vista previa al compartir**: cada enlace público muestra en WhatsApp, Telegram o Discord una imagen y un texto que cambian según el estado del torneo (grupos, en vivo, semifinales, campeón). La imagen se regenera con `npm run render:og`.
- **Imagen propia del equipo**: además de elegir un héroe, cada equipo puede subir una imagen. El panel la recorta a 16:9 (Cropper.js incluido en el proyecto, sin CDN), el servidor la valida y la convierte a WebP optimizado (512×288 y 1024×576), y se guarda en Cloudflare R2 (o en una carpeta local en desarrollo). El emblema es un héroe o la imagen propia, nunca los dos. Los cambios de la pantalla Equipos se preparan en las filas y se guardan todos juntos con «Guardar cambios», así que un héroe puede pasar de un equipo a otro en un solo guardado.
- **Zonas horarias**: las horas de los partidos se guardan en UTC; cada visitante ve su hora local.
- **Previa con ruleta (formato Previa + Doble eliminación)**: antes del playoff se arman los equipos: los inscritos confirmados entran solos y eliges cuántos equipos, un capitán por equipo y el tope de MMR. Una ruleta por rondas reparte a los jugadores; al confirmar, otra ruleta siembra la llave (letras A–F) y el torneo se juega en doble eliminación. La previa se publica como pestaña del sitio público. Ver «Previa y draft de equipos» más abajo.
- **Cuentas de jugadores**: cada jugador crea la suya con su correo, su ID de Dota, su MMR, sus roles y una contraseña; un código de 6 dígitos comprueba que el correo es suyo. Desde su panel ve los torneos abiertos, se inscribe con su MMR y sus roles de hoy, paga y sigue el estado de su inscripción. Para cambiar de correo le piden su contraseña actual y el código que llega al correo nuevo. Ver «Cuentas, inscripciones y pagos» más abajo.
- **Inscripciones con pago por torneo, sin pasarela**: el jugador paga por Yape, BCP, Bizum o IBAN y sube su captura; el organizador la revisa en la bandeja **Pagos** y confirma, pide una corrección o rechaza. Cada torneo tiene su precio en soles y en euros, sus cupos y su fecha de cierre, y los confirmados entran solos a la previa o a la lista para armar equipos.
- **Jugadores**: el registro de las personas que crearon su cuenta (nombre, región, ID de Dota, MMR, roles 1–5), con la **medalla calculada desde el MMR**, el historial de cada cambio de MMR y la consulta a Dota cuando tú la pidas. Ver «Jugadores» más abajo.
- **Panel de administración** (acceso con contraseña, varios administradores, todos con el mismo rol): torneos, reglas, equipos con emblema de héroe (127 héroes, retratos alojados en el propio proyecto) o con su propia imagen, fixture, resultados, playoffs, pagos, jugadores y administradores.

## Capturas de pantalla

| Página pública en un teléfono | Panel: resultados |
| --- | --- |
| ![Posiciones en un teléfono](docs/screenshots/public-standings-phone.png) | ![Resultados en el panel de administración](docs/screenshots/admin-results.png) |

![Panel: selector de héroe](docs/screenshots/admin-hero-picker.png)

## Inicio rápido

**Requisitos previos:** Node.js 22 o superior y npm. Se desarrolló y probó con Node 24; no hay un campo `engines`.

```bash
npm ci
cp env.example .env   # opcional: ajustes locales (puerto, contraseña, R2); ver más abajo
npm run dev
```

Luego abre:

| URL | Contenido |
| --- | --- |
| <http://localhost:3000/> | Página pública del torneo activo ("Próximamente" hasta que haya uno activo) |
| <http://localhost:3000/admin> | Panel de administración. Con una base de datos nueva, te lleva a la configuración inicial |

**Primer arranque: crear el primer administrador.** Elige una opción:

| Opción | Cómo |
| --- | --- |
| Página de configuración inicial (por defecto) | Inicia el servidor. Imprime `Setup required: open /admin/setup and use code: <código>`. Abre `/admin/setup` e ingresa un usuario, una contraseña (de 8 a 200 caracteres, con confirmación) y ese código |
| `ADMIN_PASSWORD` | Inicia con `ADMIN_PASSWORD='elige-una-contraseña' npm run dev`: el administrador `admin` se crea al arrancar y nunca se muestra la configuración inicial |

- El código de configuración generado es aleatorio (192 bits), se imprime **una sola vez** en la salida del servidor y cambia en cada arranque. Para usar uno propio, define `ADMIN_SETUP_TOKEN`.
- `/admin/setup` solo existe mientras no haya administradores; después responde 404. Los intentos tienen límite de frecuencia, igual que el inicio de sesión.
- Después, gestiona el acceso en el panel (**Administradores**). Cada administrador puede cambiar su propia contraseña desde la barra lateral (**Cambiar contraseña**), lo que además cierra sus otras sesiones.
- **Archivo `.env` (opcional, solo desarrollo).** `npm run dev`, `npm run seed:oct2026` y `npm run render:og` leen `./.env` si existe (con `--env-file-if-exists` de Node, sin dependencias nuevas). Está en `.gitignore`; parte de `env.example`, que lista `PORT`, `DATABASE_PATH`, `ADMIN_PASSWORD` y las variables del correo (`RESEND_API_KEY`, `MAIL_*`) y `R2_*`. `npm start` y Docker **no** lo leen. Si defines solo algunas de las cinco `R2_*`, el servidor no arranca y te dice cuáles faltan.
- La base de datos SQLite se crea en `./data/torneos.db` en el primer arranque y se migra automáticamente.
- Datos de demostración opcionales: `npm run seed:oct2026` crea *Torneo All vs All · Oct 2026* (7 equipos, 21 partidos) y lo deja activo. Se puede ejecutar dos veces sin problema (no hace nada si el torneo ya existe).

Lista de pasos para un torneo nuevo (en el panel):

- [ ] **Torneos**: crear el torneo y marcarlo como activo
- [ ] **Configuración**: nombre, slug, juego, zona horaria, días del calendario y horas de inicio
- [ ] **Reglas**: puntos, criterios de desempate, formato (una o dos vueltas), reglamento con formato
- [ ] **Medios de pago**: tus cuentas, solo la primera vez
- [ ] **Configuración**: precio, cupos, cierre y abrir las inscripciones
- [ ] **Pagos**: revisar las capturas y confirmar a cada jugador
- [ ] **Equipos**: armar los equipos con los inscritos y elegir un emblema de héroe para cada uno
- [ ] **Fixture**: generarlo y, si hace falta, ajustarlo a mano
- [ ] **Resultados**: registrar los resultados a medida que terminan los partidos

## Configuración

El servidor lee estas variables de entorno:

| Variable | Valor por defecto | Propósito |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP |
| `DATABASE_PATH` | `./data/torneos.db` | Archivo SQLite (su carpeta se crea si no existe) |
| `ADMIN_PASSWORD` | ninguno | Opcional. Si está definida y no hay administradores, crea al arrancar el administrador `admin` con esta contraseña. Sin ella, el primer administrador se crea en `/admin/setup` |
| `ADMIN_SETUP_TOKEN` | aleatorio en cada arranque | Código que exige `/admin/setup`. Si no se define, se genera uno aleatorio y se imprime una sola vez al arrancar (consulta la salida del servidor; con Docker, los registros del contenedor) |
| `COOKIE_SECURE` | desactivado | `1` o `true`: marca la cookie de sesión como `Secure`. Actívalo cuando se sirva por HTTPS |
| `TRUST_PROXY` | desactivado | `1` o `true`: confía en `X-Forwarded-For` / `X-Forwarded-Host` de un proxy inverso (ver más abajo) |
| `PUBLIC_BASE_URL` | vacío | URL pública de la app (por ejemplo `https://torneo-dota.jpsolutions.app`, sin barra final) para las URL absolutas de la vista previa al compartir. Vacío: se usa el origen de la solicitud (respetando `TRUST_PROXY`) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL` | vacías | Almacenamiento de las imágenes de equipos en Cloudflare R2 (bucket público). Son **todo o nada**: si defines solo algunas, el servidor no arranca y lista las que faltan. Cómo crearlas: `deploy/README.md` |
| `IMAGE_STORE` | vacío | `local` guarda las imágenes en una carpeta y las sirve la app en `/uploads`. Sin R2 es el comportamiento en desarrollo; en producción, sin R2 y sin `local`, las imágenes personalizadas se desactivan |
| `IMAGES_DIR` | `./data/uploads` (`/data/uploads` en Docker) | Carpeta del almacenamiento local |
| `RESEND_API_KEY`, `MAIL_FROM` | vacías | Clave de [Resend](https://resend.com), que envía los códigos y avisos a los jugadores, y la dirección que los envía, de un dominio verificado allí. Son **todo o nada**. Sin ellas, en desarrollo los correos se imprimen en la consola y en producción nadie puede crear ni recuperar una cuenta; quien ya la tiene sí puede entrar. Cómo crearlas: `deploy/README.md` |
| `MAIL_TEST_SMTP` | vacío | Solo desarrollo: bandeja de prueba que guarda los correos en vez de enviarlos, por ejemplo `smtp://127.0.0.1:1025` con [Mailpit](https://mailpit.axllent.org) (`docker run --rm -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit`; se leen en <http://localhost:8025>). Tiene prioridad sobre Resend. En producción el servidor no arranca con ella |
| `STREAM_PARENT_HOSTS` | vacío | Hosts, separados por comas, autorizados a incrustar el reproductor de Twitch. Vacío significa el host de la solicitud más `sites.google.com` |

`TRUST_PROXY` supone **exactamente un** proxy de confianza delante (por ejemplo, Caddy en el mismo servidor). El limitador de intentos de inicio de sesión usa entonces la entrada más a la derecha de `X-Forwarded-For`, la que agregó el proxy.

## Cómo funciona

### Rutas

| Ruta | Descripción |
| --- | --- |
| `/` | Página pública del torneo activo |
| `/t/:slug` | Página pública de cualquier torneo (archivo); 404 en español si no existe |
| `/partial`, `/t/:slug/partial` | El contenido de la página como fragmento HTML (se usa para la actualización en vivo) |
| `/events`, `/t/:slug/events` | Flujo de eventos enviados por el servidor, SSE (`hello`, `change`, `ping`) |
| `/robots.txt` | Permite las páginas públicas y excluye `/admin` |
| `/healthz` | Estado de salud para Docker/monitoreo: `200 {"status":"ok"}` si la base responde, `503` si no |
| `/admin` | Panel: abre los resultados del torneo activo |
| `/admin/setup` | Configuración inicial (solo mientras no haya administradores; después, 404) |
| `/admin/cuenta` | Cambiar tu propia contraseña |
| `/cuenta` | «Mi cuenta». Con sesión de jugador, su panel: torneos abiertos y sus inscripciones. Solo con sesión de administrador, lleva a `/admin`. Sin sesión, a `/cuenta/entrar` |
| `/cuenta/entrar` | Entrada única: el jugador escribe su correo y el administrador su usuario. `/admin/login` sigue funcionando |
| `/cuenta/tienes-cuenta?torneo=:slug` | «¿Ya tienes cuenta?»: aparece al pulsar «Inscribirme» sin haber entrado |
| `/cuenta/crear`, `/cuenta/recuperar` | Crear cuenta y recuperar la contraseña |
| `/cuenta/yo?torneo=:slug` | JSON que usa la página pública para mostrar al jugador su nombre y el estado de su inscripción |
| `/cuenta/torneos/:slug/inscribirme` | Elegir medio, pagar y subir la captura |
| `/cuenta/inscripciones/:id`, `/cuenta/pagos`, `/cuenta/ficha` | Estado de una inscripción, todos sus pagos y sus datos |
| `/admin/pagos` | Bandeja de pagos de todos los torneos; `/admin/pagos/:id` revisa uno y `/admin/pagos/manual` inscribe a mano a quien ya tiene cuenta |
| `/admin/medios-de-pago` | Yape (con QR), BCP, Bizum e IBAN, con su historial de cambios |
| `/admin/torneos`, `/admin/usuarios` | Lista de torneos y de administradores |
| `/admin/jugadores` | Registro de jugadores, con filtros; `/admin/jugadores/:id` es la ficha |
| `/admin/t/:id/previa` | Previa de un torneo con draft: participantes, equipos, capitanes y tope (se guarda solo) |
| `/admin/t/:id/previa/ruleta` | Tablero y turno a pantalla completa de la ruleta |
| `/admin/t/:id/previa/confirmar` | Revisión de los equipos antes de confirmar la previa |
| `/t/:slug/libres` | Redirige a la pestaña «Previa» del sitio público del torneo en vivo |
| `/admin/jugadores/medallas` | Cortes de MMR por medalla y regiones |
| `/admin/t/:id/{config,inscritos,reglas,equipos,fixture,resultados,playoffs}` | Pantallas de cada torneo |
| `/assets/*` | CSS, JS, imágenes y retratos de héroes |

Las páginas públicas no envían cabeceras que impidan incrustarlas, por lo que se muestran dentro de un iframe de Google Sites. El panel y el área de jugadores (`/cuenta`) envían `X-Frame-Options: DENY` y `frame-ancestors 'none'`: por eso «Mi cuenta» e «Inscribirme» se abren en una pestaña nueva.

**«Mi cuenta»** está arriba a la derecha en todas las páginas públicas, haya o no inscripciones. A quien ya entró como jugador, la página le muestra su nombre y su inscripción en lugar de «Inscribirme». Dentro de Google Sites eso no se ve, porque el navegador no envía ahí la sesión; el botón sí lo reconoce al abrir la pestaña nueva.

### Reglas

- Los puntos por victoria y por derrota se configuran en cada torneo (por defecto **victoria 1, derrota 0**; no hay empates).
- Clasificación: primero los puntos y, después, los criterios de desempate configurados **en el orden elegido** (Reglas > Desempate). Se pueden reordenar, quitar (incluso todos) y agregar. Cada criterio se aplica solo a los equipos que siguen empatados:
  - **Diferencia K − D** y **Más kills**: los de las partidas del fixture.
  - **Resultado directo** (resultado jugado entre los empatados): entre 2 equipos gana quien ganó su partido; entre 3 o más cuenta una mini-liga con los partidos jugados solo entre ellos.
  - **Juego adicional**: una partida extra entre los empatados (Fixture > *Agregar partida de desempate*). No cuenta para puntos, victorias, kills, K−D ni partidos jugados; solo la usa este criterio. Mientras el empate en la zona de clasificación siga sin decidirse, la tabla indica **"Pendiente de juego adicional"**.
  - Por defecto: K−D y luego más kills.
- Si un empate sobrevive a todos los criterios, se marca como **"Empate sin resolver"** y los equipos de las semifinales se eligen a mano (Playoffs > Elegir equipos manualmente).
- Avanzan los **4 primeros**. Semifinales: 1.º vs 4.º y 2.º vs 3.º. Los ganadores juegan la final.
- Mientras la fase de grupos está en curso, la pestaña Playoffs muestra una *proyección* con la tabla actual.

### Partidas de Dota

**Cómo obtener el Match ID.** En el cliente de Dota 2 abre tu perfil, entra en el historial de partidas y elige la partida: el número de 10 dígitos aparece en el detalle (junto al título, con un botón para copiarlo). También es el número al final de la dirección de la partida en Dotabuff u OpenDota.

**Cómo importarlo.** En **Resultados** (o **Playoffs**), abre «Importar desde Dota» en el juego, pega el Match ID y pulsa **Buscar**. Si aparece «✓ Partida encontrada · mm:ss · 42 – 41» (primero el marcador del ganador), elige **quién ganó esta partida** y pulsa **Autocompletar**: se rellenan el ganador y las kills/deaths (kills = puntaje de cada bando; deaths = suma de las muertes de sus jugadores). La app deduce sola qué equipo jugó de Radiant a partir de quién ganó, y lo usa en el detalle público. Revisa y **Guarda**: el detalle de la partida se guarda con el juego. Si cambias los números a mano después de autocompletar, la app no guarda el detalle (no podría coincidir con el marcador); quita el Match ID para cargar el juego solo a mano. Sin Match ID todo funciona como siempre.

**Privacidad.** OpenDota solo tiene las partidas de jugadores que activaron **«Exponer datos públicos de partidas»** (en Dota 2: Ajustes > Opciones > Avanzadas). Si ningún jugador lo activó, la partida no se encuentra o sus jugadores salen como «Anónimo». De cada partida se guarda solo lo necesario para mostrarla: nick público, héroe, kills/deaths/asistencias, nivel, oro y experiencia por minuto, last hits/denies, daño, baneos, duración y primera sangre; no se guardan IDs de cuenta ni la respuesta completa del proveedor. Las consultas a OpenDota se hacen siempre desde el servidor (timeout de 8 s, un reintento ante errores 5xx, caché de 10 minutos) y con límite de frecuencia por administrador.

### Reglamento con formato

En **Reglas** el reglamento se escribe con un editor de botones (título, subtítulo, negrita, cursiva, subrayado, tachado, listas con viñetas o numeradas con sangría, resaltado dorado/verde/rojo, nota destacada, enlace, separador y quitar formato) y una vista previa que usa la misma hoja de estilos (`public/rulebook.css`) y las mismas fuentes que la web pública. Lo que se pega de Word o WhatsApp se limpia en el navegador, y el servidor vuelve a filtrarlo al guardar y al mostrarlo con una lista estricta de etiquetas (sin scripts, estilos, imágenes ni enlaces `javascript:`; los enlaces solo `http(s)` y `mailto`, siempre con `rel="noopener noreferrer"`). El límite es de 60 000 caracteres. Un reglamento escrito con la sintaxis anterior (`## Título`, `- ítem`) se convierte solo hasta que se guarde desde el editor.

### Previa y draft de equipos

Un torneo puede crearse con el formato **Previa + Doble eliminación**. Nace en la previa: no tiene equipos, llaves ni resultados hasta que se confirman los equipos y se siembra la llave.

1. **Participantes**: son los inscritos con el pago confirmado y entran solos mientras la previa está abierta. «Dejar fuera» saca a alguien del sorteo sin tocar su inscripción ni su pago, y se puede volver a incluir; si era capitán o ya estaba asignado, la pantalla avisa de lo que cambia.
2. **Equipos y capitanes**: eliges la cantidad de equipos (5 jugadores cada uno) y un capitán por equipo con un buscador sobre los participantes. Durante la previa los equipos no tienen letra: se muestran como **«Team ?»** con su color y el **nombre del capitán como título**, porque las letras se reservan para el playoff. Cada equipo muestra su **promedio de MMR** por jugador. La configuración se guarda sola y la lista «Listo para girar» dice qué falta: sin todos los capitanes no se abre la ruleta.
3. **Tope de MMR**: 24 200 por defecto en los torneos nuevos, editable. Si un pick lo pasa, la pantalla lo avisa en grande con las alternativas que sí entran y se puede confirmar igual; no bloquea.
4. **Ruleta por rondas**: en cada ronda cada equipo con cupo elige una vez. La **ronda 1** es con ruleta; **desde la 2, antes de la primera elección de cada ronda, eliges «Ruleta» o «Inversa»** y puedes cambiarlo mientras la ronda no tenga elecciones. Con **ruleta** se sortea solo entre los equipos que aún no eligieron en la ronda (los que ya eligieron se ven rayados) y el último elige sin girar; con **inversa** no hay ruleta: se elige en el orden inverso de la ronda anterior, visible como una cola numerada, y un enlace discreto «Contingencia…» pasa el turno al final tras escribir `SALTAR`. **Invalidar ronda N…** borra todas las elecciones de la ronda más reciente (nunca de una anterior) tras escribir `INVALIDAR RONDA N`; sus jugadores vuelven a libres. Una grilla de rondas muestra quién eligió a quién y en qué orden, y la tira inferior el total, lo que queda y el promedio de cada equipo. La ruleta suena mientras gira (un clic por clavija) y al caer, con confeti; se puede silenciar y respeta `prefers-reduced-motion`. El selector de jugadores busca sin tildes, filtra por rol y por «Solo los que entran en el tope», ordena por MMR o nombre e indica si cada uno entra en el tope. Cada giro y cada pick se guarda al instante, así que se puede cerrar y retomar. **Invalidar giro** solo se activa al escribir `INVALIDAR`.
5. **Confirmar**: una pantalla de revisión muestra todos los equipos y sus totales; exige cinco jugadores por equipo y, si alguno pasa el tope, marcar «Revisé los equipos sobre el tope». Crea los equipos (todavía «Team ?») sin liga y abre la **siembra**.
6. **Siembra del playoff**: las letras A–F de la llave de doble eliminación se llenan de a un equipo: pulsando un lugar se elige entre «Girar para el lugar X» (una ruleta solo con los equipos sin lugar, sorteada en el servidor) o «Asignar a mano», y «Girar la siguiente letra» las llena en orden. Cualquier lugar se puede quitar y el último equipo entra solo. Al confirmar, los equipos pasan a llamarse Team A–F, el torneo se convierte en doble eliminación y se abren las **Llaves**: el que gana sube, el que pierde baja a su lugar de la llave inferior y la gran final enfrenta al ganador de arriba con el de abajo, a las partidas que se configuren en Reglas. La llave se adapta de **2 a 16 equipos**: toma la siguiente potencia de 2 (4, 8 o 16) y los lugares que faltan son *byes* (pasan directo a la ronda 2) para las últimas letras, como E y F con 6 equipos; con 2 equipos se juega una final directa. «Reabrir previa» funciona mientras la siembra no esté confirmada. Mientras la previa o la siembra estén abiertas, Equipos, Fixture, Resultados y Playoffs redirigen a ellas incluso por URL directa. Se puede **deshacer la última elección**.
7. **Pestaña «Previa» en el sitio público**: mientras el torneo con previa esté en vivo y no hayan empezado los playoffs, su página pública abre en la pestaña «Previa» (antes de «Partidos») con **Equipos** (capitán como título, «Team ?», total, promedio y cupos) y **Jugadores libres** (todos, sin paginar; buscador, chips de rol y orden por nombre o MMR). Se actualiza sola con cada cambio de la previa. El enlace antiguo `/t/:slug/libres` redirige a la pestaña.

### Cuentas, inscripciones y pagos

Jugadores y administradores entran por el mismo sitio, **«Mi cuenta»**, y cada uno llega a su panel. Son cuentas distintas: quien organiza y además juega puede tener las dos abiertas en el mismo navegador, y entonces su panel de jugador muestra «Administración». Para entrar a la de jugador desde el panel de administración: **Cambiar contraseña › Abrir mi panel de jugador**. Cada «Salir» cierra solo su propia sesión.

1. **El jugador crea su cuenta** en `/cuenta/crear` con correo, ID de Dota, MMR, roles y contraseña. La cuenta existe recién cuando escribe el código que le llega al correo. Su nombre en el torneo es el apodo que Dota devuelve para su ID. No se piden nombres, apellidos ni teléfono.
2. **Indica su MMR y sus roles de hoy, paga y sube su captura.** Los dos se piden en cada inscripción, también en los torneos gratis, y el MMR hay que corroborarlo cada vez. Ve las cuentas del organizador con el titular, y el precio en la moneda del medio que elija. No hay pasarela: la aplicación nunca cobra.
3. **El organizador revisa** en **Pagos**. La pantalla avisa si la operación ya se usó, si el monto es menor o si no quedan cupos, y aun así deja decidir. El cupo se ocupa al confirmar, no al enviar.
4. **El jugador se entera** en su panel y por correo. Si un correo no sale, la decisión se mantiene y la pantalla lo dice.

| Estado | Lo ve el organizador | Lo ve el jugador |
| --- | --- | --- |
| `revision` | Por revisar | En revisión |
| `observado` | Observado | Necesita corrección |
| `confirmado` | Inscrito | Inscrito |
| `anulado` | Anulado | Anulada |

- Las capturas y el QR de Yape se guardan **dentro de la base de datos**, no en R2: allí todo es público. Solo las ven su dueño y los administradores, y entran en la misma copia de seguridad.
- Las devoluciones se hacen fuera de la aplicación y se marcan a mano.
- Cada cambio en **Medios de pago** queda en un historial que nadie puede editar ni borrar.
- Un torneo sin precio es gratis: el jugador pide su cupo sin captura y el organizador lo confirma.

### Jugadores

Un registro global (no pertenece a ningún torneo) de las personas que crearon su cuenta. Vive en `/admin/jugadores` y sus datos no crean equipos. La única forma de entrar es registrarse: nadie se añade a mano.

- **La medalla se calcula, nunca se escribe.** Cada jugador guarda su MMR y la medalla sale de la tabla `medal_thresholds`, que es la que la liga ya tenía en su hoja: 0–150, 151–300, … (150 por estrella y la V de cada medalla cubriendo el resto del tramo), Divino de 4 620 a 5 619 e Inmortal desde 5 620. Los cortes se editan en `/admin/jugadores/medallas` sin tocar código. Con esa tabla, 5 260 → Divino IV, 5 100 → Divino III y 4 940 → Divino II, igual que la hoja.
- **Corroborado.** El ID de Dota se corrobora una vez y desde entonces solo lo cambia un administrador. El MMR se corrobora **en cada torneo**: al inscribirse el jugador indica el de hoy y vuelve a «Por corroborar», aunque sea el mismo número. Si ya tenía uno corroborado, ese sigue contando hasta que un administrador corrobore el nuevo; al lado se lee «Por corroborar: indicó 4,500». Si nadie lo corroboró nunca, cuenta el último que indicó, con la marca «Indicado por el jugador». Quien se inscribe a mano también vuelve a «Por corroborar». Nada de esto frena una inscripción. «MMR por revisar» junta a quienes tienen en Dota una medalla a 2 estrellas o más de su MMR.
- **Historial de MMR.** Cada cambio guarda la fecha, el valor y quién lo hizo. Lo que el jugador indicó en cada inscripción queda además en el historial de esa inscripción.
- **Bloquear.** Desde la ficha, un administrador bloquea una cuenta: se cierran sus sesiones y no puede entrar hasta que la desbloquee. Sus inscripciones no cambian, y ni su correo ni su ID de Dota sirven para crear otra cuenta. La lista marca a los bloqueados y los reúne en «Bloqueados».
- **Roles y región.** El jugador indica sus roles junto a su MMR al crear su cuenta y otra vez en cada inscripción, donde salen marcados los últimos: de 1 a 3 posiciones (1 Hard Carry, 2 Mid, 3 Off Lane, 4 Support 4, 5 Support 5). También los cambia cuando quiera en **Mi ficha**, igual que su región. Un administrador también puede corregirlos, también de 1 a 3; si el jugador tenía otra cantidad desde antes de esta regla, puede corroborarlo sin tocarla. Si guarda un formulario que abrió antes de un cambio del jugador, solo se aplica lo que el administrador tocó.
- **ID de Dota obligatorio y único.** Es el ID de amigo de 32 bits, no el enlace de Steam. Al editar una ficha puedes pulsar **Consultar**: la app pregunta a OpenDota en ese momento (no hay cron), muestra el apodo y la medalla de referencia, y rechaza un ID que ya pertenezca a otro jugador. La cabecera de la lista tiene **Actualizar desde Dota**, que hace esa consulta con todos los jugadores.
- **El MMR registrado manda.** OpenDota no entrega el MMR: `/players/{account_id}` devuelve `rank_tier` (la medalla de sus últimas partidas) y `leaderboard_rank` (puesto de líder, solo Inmortal), mientras que `competitive_rank`, `solo_competitive_rank` y `mmr_estimate` vienen en `null` incluso para una cuenta Inmortal, y `/playersByRank` responde 404. Por eso **Actualizar desde Dota** refresca el apodo, la medalla de referencia y la fecha, y nunca toca el MMR: se escribe a mano. Si la medalla que da Dota se aleja de la del MMR, el jugador aparece en **MMR por revisar** con las dos.
- **El apodo no pisa el nombre.** El apodo que devuelve Dota se guarda aparte y también sirve para buscar al jugador.
- **Medallas y regiones.** `/admin/jugadores/medallas` edita los 36 cortes de la tabla: escribes solo el MMR donde empieza cada estrella y el final se calcula (si Heraldo II empieza en 120, Heraldo I llega hasta 119), así que **ningún MMR puede quedarse sin medalla**. El formulario avisa antes de enviar si un corte no es mayor que el anterior, muestra cuántos jugadores tiene cada medalla, tiene un probador de MMR (responde mientras escribes) y un botón para **restaurar los valores por defecto**.
- **Búsqueda flexible.** El buscador ignora mayúsculas, tildes y signos: `watsúbro`, `WATSU` y `tradeo-` encuentran a Watsubro y Tradeo; con varias palabras exige que todas aparezcan (`wtf negrito`).
- **Regiones por tabla.** `pool_regions` viene con PE y EU; en la pantalla de medallas se agrega otra y no se puede quitar una que tenga jugadores.
- Los iconos de medalla se sirven desde el propio proyecto (`public/ranks/`, 8 archivos de 64 px) y se descargan con `npm run fetch:ranks`, igual que los retratos de héroes.

### Zonas horarias

| Dónde | Comportamiento |
| --- | --- |
| Almacenamiento | El inicio y el fin de cada partido son instantes ISO en UTC |
| Panel de administración | Los campos y las etiquetas usan la **zona horaria del torneo** (por defecto `America/Lima`, editable en Configuración) |
| Página pública | Las horas y los encabezados de día usan la zona del **visitante**, con una nota como "Horarios en tu hora local (Europe/Madrid)". Sin JavaScript, el servidor muestra la zona del torneo |

Cambiar la zona de un torneo mantiene los partidos existentes en el mismo instante; solo cambia cómo se leen. "En juego" y "Siguiente" se calculan con instantes reales.

### Tiempo real

- Al guardar en el panel se emite un evento dentro del proceso. Las páginas públicas conectadas reciben `change` por SSE, vuelven a pedir `/partial` y lo reemplazan, conservando la pestaña seleccionada y el filtro de equipo.
- Se envía un latido cada 25 s. Las conexiones tienen un tope (500 en total y 10 por cliente; las demás reciben `503`). El cliente se reconecta con retroceso exponencial acotado.
- **Ejecuta una sola instancia.** Los eventos viven en memoria, así que un segundo proceso de Node no avisaría a los visitantes del primero.

### Partida en vivo

Los datos en vivo de Dota no se pueden obtener solos (OpenDota solo lista las partidas de alto ranking, nunca las privadas), así que el admin marca cuál se está jugando. En **Resultados** (o **Playoffs**), pulsa **▶ Marcar en vivo** en el juego que empieza; se habilita cuando están los dos equipos y solo para el siguiente juego sin resultado de la serie. Se pueden marcar varios partidos a la vez (uno por partido), y **■ Quitar en vivo** apaga el de ese partido a mano. Si hay transmisión, **📺 Pasar al stream** marca cuál de los partidos en vivo es el que se está transmitiendo (solo uno a la vez; es opcional). Al guardar el resultado de ese juego, si la serie sigue abierta el «en vivo» pasa solo al siguiente juego (y sigue en el stream si lo estaba); se apaga cuando la serie queda decidida, y si se borra el resultado, cambian los equipos o se reinician los playoffs.

En el sitio público, la pestaña «En vivo» lista una fila por partido en juego sobre el reproductor (el de la transmisión primero y en violeta, con el rótulo «En transmisión: A vs B» sobre el video), las tarjetas se resaltan con «En juego» y todas las pestañas muestran un aviso con enlace («En juego: A vs B» o «N partidas en juego»). Sin partida marcada, nada de esto aparece. Con `prefers-reduced-motion` no hay parpadeo.

### Transmisión en vivo

Define el enlace en **Configuración > Transmisión en vivo**. La pestaña pública "En vivo" lo incrusta (un punto rojo marca la pestaña mientras haya transmisión configurada).

| Plataforma | Enlaces aceptados |
| --- | --- |
| Kick | `kick.com/<canal>` |
| Twitch | `twitch.tv/<canal>`, `twitch.tv/videos/<id>` |
| YouTube | `watch?v=`, `youtu.be/`, `/live/<id>`, `/embed/<id>`, `/channel/UC…/live` (los enlaces con `@usuario` no se pueden incrustar) |

- Solo se aceptan enlaces `https`; la URL de incrustación se reconstruye a partir de las partes validadas, nunca desde el texto original.
- **Hosts padre de Twitch:** Twitch solo reproduce en páginas cuyo host se le indicó. Por defecto, esta aplicación le informa el host de la solicitud y `sites.google.com`. Si Twitch no se reproduce dentro de tu página de Google Sites, el host que la incrusta puede ser un subdominio de `*.googleusercontent.com`: agrégalo a `STREAM_PARENT_HOSTS`.
- Los **bloqueadores de anuncios** pueden bloquear los reproductores incrustados. La pestaña indica a los visitantes que lo desactiven o que abran la página del canal.
- Twitch documenta un tamaño mínimo de reproductor de 400×300 px. El marco es un 16:9 adaptable, así que en teléfonos muy estrechos puede ser más pequeño que eso.

## Arquitectura

**Tecnologías:** Node.js + TypeScript, [Hono](https://hono.dev) con renderizado en servidor mediante `hono/jsx`, `better-sqlite3` (SQL, sin ORM), JavaScript sin frameworks en el cliente (sin paso de compilación) y Vitest. En desarrollo `tsx` ejecuta el TypeScript directamente; en producción se compila a `dist/` y se ejecuta con `node`.

```text
src/
  server.ts, app.ts   punto de entrada y composición de la aplicación
  config.ts, clock.ts opciones de entorno, reloj inyectable
  db/                 ejecutor de migraciones, conexión, repositorio (todo el SQL vive aquí)
  domain/             lógica pura: fixture, posiciones, playoffs, enlaces de transmisión
  services/           casos de uso que combinan repositorio y dominio
  admin/              rutas y vistas del panel
  player/             rutas y vistas del área de jugadores (/cuenta)
  public/             modelo público (datos de la vista), rutas, vistas, SSE
  auth/               contraseñas, sesiones, limitador de inicio de sesión
  format/             formato de fechas y aritmética de zonas horarias
  data/               lista de héroes
  mail/               puerto Mailer: Resend, consola en desarrollo; textos y diseño de los correos
  storage/            puerto ImageStore y adaptadores (Cloudflare R2 con SigV4, carpeta local)
  images/             validación y conversión de imágenes con sharp
  dota/               puertos DotaMatchSource y PlayerSource, adaptadores de OpenDota, mapeo de la partida
migrations/           archivos SQL solo hacia adelante: 001_init.sql ... 031_only_registered_players.sql
deploy/               despliegue con Docker: compose, .env de ejemplo, bloque de Caddy y guía
Dockerfile            imagen de producción (varias etapas, compila a dist/)
public/               archivos estáticos: CSS, JS del cliente, retratos de héroes, iconos de medalla, imágenes
scripts/              datos de ejemplo y descargadores de retratos de héroes e iconos de medalla
test/                 pruebas con Vitest (SQLite en memoria)
odd/                  plan de la funcionalidad, maquetas y registro de revisiones
docs/screenshots/     imágenes usadas en este README
```

**Migraciones:** los archivos `migrations/NNN_name.sql` se aplican en orden al arrancar, cada uno en una transacción, y la versión se guarda en `PRAGMA user_version`. La aplicación no arranca si alguna falla. Son solo hacia adelante: **nunca edites una migración que ya se aplicó**; agrega un archivo nuevo.

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Inicia con observación de archivos (`tsx watch`) y carga `./.env` si existe |
| `npm run build` | Compila TypeScript a `dist/` (`tsc -p tsconfig.build.json`) |
| `npm start` | Inicia la versión compilada (`node dist/server.js`); ejecuta antes `npm run build` |
| `npm test` | Ejecuta todas las pruebas una vez (`vitest run`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed:oct2026` | Carga el torneo de octubre de 2026 (idempotente) |
| `npm run render:og` | Regenera `public/img/og.jpg` y `apple-touch-icon.png` con Chrome (necesita Chrome instalado o `CHROME_PATH`) |
| `npm run render:mail` | Regenera `public/img/mail-head.jpg`, la imagen de cabecera que llevan dentro los correos (también necesita Chrome) |
| `npm run fetch:heroes` | Descarga los retratos de héroes que falten en `public/heroes/` (ya están incluidos en el repositorio; usa `-- --force` para volver a descargarlos) |
| `npm run fetch:ranks` | Descarga los iconos de medalla que falten en `public/ranks/` (ya están incluidos; usa `-- --force` para volver a descargarlos) |

- **TDD:** primero se escribe la prueba que falla y después el código. Las pruebas de rutas usan `app.request()` sobre una base de datos en memoria.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`, ...), un cambio revisable por commit, con sus pruebas.
- Los ejecutores de pruebas están limitados a dos procesos de trabajo a propósito (`VITEST_MAX_WORKERS`); no lo aumentes en una máquina compartida.

## Despliegue

Se despliega con **Docker** detrás de un Caddy existente. La imagen se construye dentro de Docker desde GitHub, así que en el servidor no hace falta instalar node, npm ni git.

```bash
# en el servidor, con deploy/compose.yml y un .env (ver deploy/.env.example)
docker compose up -d --build
```

Guía completa en español, con primer despliegue, actualización, reversión, copias de seguridad y solución de problemas: **[deploy/README.md](deploy/README.md)**.

| Ajuste (en `.env`) | Motivo |
| --- | --- |
| `COOKIE_SECURE=1` | La cookie de sesión solo se envía por HTTPS |
| `TRUST_PROXY=1` | Dirección de cliente correcta para el límite de inicios de sesión y host correcto para Twitch |
| `DATABASE_PATH=/data/torneos.db` | El archivo SQLite vive en el volumen `torneo-dota_data` |

> **Los datos están en el volumen `torneo-dota_data`. `docker compose down -v` los borra.** Sobreviven a reinicios y caídas; antes de actualizar haz una copia, porque una migración puede borrar datos (ver `deploy/README.md`). Usa siempre `docker compose down` sin `-v`.

El primer código de configuración inicial aparece en `docker compose logs torneo-dota`; también puedes definir `ADMIN_PASSWORD` o `ADMIN_SETUP_TOKEN` en el `.env`. Para probar la imagen en local: `docker compose -f deploy/compose.local.yml up -d --build` (publica solo en `127.0.0.1:3097`).

**Copias de seguridad:** ver `deploy/README.md` (copia consistente con la app en marcha usando la API de copia de SQLite).

## Créditos y aviso legal

Hecho por **jpsolutions** — <https://jpsolutions.app>

Dota 2 y las ilustraciones de héroes son marcas/copyright de Valve Corporation; este proyecto no está afiliado ni respaldado por Valve.

Licencia: por definir.
