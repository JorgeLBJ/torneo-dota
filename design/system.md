# Sistema de diseño — torneo-dota

Dos superficies con tokens propios: el **panel de administración** (denso, oscuro azulado) y la
**página pública** (Dota 2, oscura casi negra, tipografía de fantasía). No comparten variables;
solo comparten la idea de oro como acento.

## Panel de administración — `public/admin.css`

### Color

| Token | Valor | Uso |
| --- | --- | --- |
| `--bg` | `#0c0e18` | Fondo de la página |
| `--panel` | `#141726` | Tarjetas, barra lateral, diálogos |
| `--panel-2` | `#1b1f33` | Controles, filas de tabla en móvil, menús |
| `--line` | `#272c45` | Bordes de 1 px y separadores |
| `--fg` | `#eceef7` | Texto principal |
| `--muted` | `#8d93b0` | Texto secundario, etiquetas, `th` |
| `--gold` | `#e6b65f` | Acento: foco, botón primario, enlaces, cifras clave |
| `--gold-soft` | `rgba(230,182,95,.14)` | Fondo de avisos, píldoras y estados activos |
| `--win` | `#5fd3a2` | Éxito, ganador, confirmado |
| `--loss` | `#e57580` | Error, borrar, perdedor |

Estado `color-scheme: dark` (`public/admin.css`).

### Tipografía

| Token | Valor | Uso |
| --- | --- | --- |
| `--fd` | `"Saira Condensed","Arial Narrow",sans-serif` | Títulos `h1` 34 px/800, `h2` 20 px/700, cifras grandes; siempre `text-transform: uppercase` |
| `--fb` | `"Figtree","Segoe UI",system-ui,sans-serif` | Cuerpo `14px/1.5` |
| — | `11px` + `letter-spacing:.08em` + uppercase | Encabezados de tabla (`th`), etiquetas de navegación |

Las fuentes se cargan desde Google Fonts en `src/admin/views/layout.tsx` (`FONTS`); el sistema local
de cada fuente (`Arial Narrow`, `Segoe UI`) es el respaldo obligatorio en artboards.

### Espacio, radio y sombra

| Grupo | Valores | Fuente |
| --- | --- | --- |
| Padding de `main` | `24px 32px 60px`; móvil `18px 16px 48px` | `public/admin.css` |
| Gap de `main` | `18px` | `public/admin.css` |
| Padding de `.card` | `18px` | `public/admin.css` |
| Gaps de rejilla | `14px`, `12px` | `public/admin.css` |
| Alto de control | `--control-h:40px`, `--control-h-sm:32px` | `public/admin.css` |
| Radio | `99px` botones/píldoras · `14px` tarjetas/diálogos · `12px` barras · `10px` avisos/emparejamientos · `9px` inputs/selects · `8px` `.badge`/miniaturas | `public/admin.css` |
| Sombra | `0 14px 40px rgba(0,0,0,.55)` menús · `0 20px 60px rgba(0,0,0,.6)` diálogos · `0 8px 24px rgba(0,0,0,.45)` barra de guardado | `public/admin.css` |

### Componentes

- **`.btn`**: píldora de 40 px (`sm`: 32 px), borde `--line`, fondo transparente; `:hover` borde y texto `--gold`; `.pri` relleno `--gold` con texto `#1a1405`; `.danger:hover` usa `--loss`. En la barra lateral ocupan el ancho completo (`src/admin/views/layout.tsx`).
- **`.card`**: `--panel`, borde `--line`, radio 14 px, padding 18 px (`public/admin.css`).
- **`.badge`**: cuadrado de 28 px con el código del equipo; color por `--tc` desde `PALETTE` y fondo `color-mix(... 16%, transparent)` (`src/admin/views/layout.tsx`).
- **`.pill`**: mayúsculas de 11 px, borde `--line`; `.ok` verde, `.next` oro sobre `--gold-soft`.
- **`.flash`**: aviso de 13 px; `.ok`, `.error`, `.warn` con el color de estado al 10 % de fondo.
- **Formularios**: `label.f` en rejilla de 12 px con etiqueta `--muted`; inputs de 40 px, radio 9 px, fondo `--panel-2`; `select` con un chevron SVG propio en `--gold`.
- **Tablas**: `th` 11 px mayúsculas `--muted` con borde inferior; `td` 8 px de padding y borde inferior `--line`; en móvil (`≤760px`) `table.cards` se apila en tarjetas con `data-label`.
- **Foco**: un solo estilo, `outline: 2px solid var(--gold); outline-offset: 2px`; los controles con borde pasan su borde a transparente al enfocarse.
- **Navegación**: `aside` de 230 px fija, `nav.side a.on` con `--panel-2` y `box-shadow: inset 2px 0 0 var(--gold)`; en móvil la navegación pasa a fila con scroll horizontal.
- **Movimiento**: `@keyframes spin` para el spinner (2.4 s con `prefers-reduced-motion`), `cap-new-row` 0.85 s para la fila nueva de capturas; el resto sin animación.

### Paleta de acentos por equipo — `src/admin/views/layout.tsx`

`#e6b65f`, `#6fa8ff`, `#5fd3a2`, `#c58cff`, `#ff8f6b`, `#e57580`, `#62d0e0` (asignada por
`id % 7`). Se usa solo en `.badge` de equipo.

## Página pública — `public/site.css`

### Color

| Token | Valor | Uso |
| --- | --- | --- |
| `--bg` | `#07080a` | Fondo |
| `--panel` | `#0f1114` | Tarjetas y tablas |
| `--panel-2` | `#15181c` | Degradados y píldoras |
| `--line` | `rgba(255,255,255,.08)` | Bordes |
| `--line-2` | `rgba(200,170,110,.28)` | Bordes dorados de sección |
| `--fg` | `#e8e4dc` | Texto |
| `--muted` | `#8c8a86` | Texto secundario |
| `--gold` | `#c8aa6e` | Acento |
| `--gold-hi` | `#f0dcaa` | Acento alto, cifras, títulos |
| `--crimson` | `#c23c2a` | En vivo, pulso |
| `--radiant` | `#6dbf4b` | Lado Radiant, victoria |
| `--dire` | `#d2452f` | Lado Dire, derrota |

### Tipografía

| Token | Valor | Uso |
| --- | --- | --- |
| `--fd` | `"Cinzel", Georgia, serif` | `h1` 900, títulos de sección, nombres de equipo |
| `--fl` | `"Barlow Condensed","Arial Narrow",sans-serif` | Etiquetas, cifras de tabla, `.kicker` con `letter-spacing:.38em` |
| `--fb` | `"Barlow","Segoe UI",system-ui,sans-serif` | Cuerpo `15px/1.5` |

### Espacio, radio y sombra

- `main` `30px 16px 70px`; ancho `min(1080px,100%)`, y `min(1440px,100%)` en Partidos.
- **Radio 0 en casi todo** (tarjetas, tablas, botones): el filo recto es la firma de la página pública.
- Sin sombras de caja; solo `text-shadow: 0 2px 30px rgba(0,0,0,.4)` en el `h1` y `drop-shadow` del Aegis.
- Separación entre paneles: `gap: 26px`.

### Componentes

- **`.tabs`** fijas arriba con `backdrop-filter: blur(10px)`; pestaña activa en `--gold-hi` con subrayado degradado.
- **`.match`** con barra Radiant a la izquierda y Dire a la derecha (3 px), retratos 16:9 y marcador central en `--fd`.
- **`.tbl-wrap`** con borde `--line` y `th` en `#0b0c0f`; `tr.q` marca la zona de clasificación con `inset 3px 0 0 var(--gold)`.
- **`.tag`** y **`.chip`** rectangulares, mayúsculas, `letter-spacing` amplio.
- **`.aegis`** con degradado radial dorado al 20 % y SVG en línea.
- En `≤760px` las rejillas pasan a una columna y `.link` del bracket se oculta.

## Reglas de combinación

- Oro = acento y jerarquía; verde = éxito/confirmado; rojo = error/peligro. Ningún color de estado se usa como decoración.
- Titulares siempre en la fuente de display y en mayúsculas; cifras en `font-variant-numeric: tabular-nums` cuando se alinean en columna.
- Los artboards de nuevas funciones del panel usan los tokens de administración, no los de la página pública.
