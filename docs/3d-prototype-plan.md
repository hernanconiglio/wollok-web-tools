# Prototipo: vista 3D en primera persona (raycasting) — plan

Rama: `feature/raycasting-3d` (desde `upstream/main` @ `80abd56`, v2.1.1).
Estado: **solo análisis y plan**, todavía no hay código de producción.

Restricciones: modo 3D opt-in, sin cambios en el comportamiento 2D, sin tocar el stdlib de Wollok ni wollok-ts, sin push ni PRs.

---

## 1. Cómo fluye un frame hoy

### LocalGame (intérprete en el browser)

```
LocalGame.start()                                   game.ts:47
  interpreter.exec(programa)        → corre el `program` Wollok (addVisual, onTick, onPressDo…)
  new p5(sketch(...))               → sketch.ts:11

p5.preload                                           sketch.ts:22
  carga BASE64_IMAGES + imágenes del proyecto en Map<path, p5.Image>
  (si una imagen falla, la reemplaza por wko.png)
p5.setup                                             sketch.ts:44
  createCanvas(game.canvasResolution)  = round(width)*cellSize × round(height)*cellSize
  resizeCanvas() solo cambia el tamaño CSS (escala al contenedor)

p5.draw  (≈60 fps, cada frame)                      sketch.ts:51
  └─ game.step(p, {images, sounds, ...})             game.ts:88
      └─ render.ts step()                            render.ts:139
          ├─ game.flushEvents(millis)  → interpreter.send('flushEvents', game, ms)
          │     ejecuta en Wollok los onTick vencidos y los eventos de teclado/mouse encolados
          ├─ updateSound()             → lee game.soundStates (estado de Wollok) y sincroniza Howler
          └─ render(game, sketch, images)            render.ts:186
              ├─ drawBackground()      → boardGround estirado o ground repetido por celda
              ├─ for visual of game.visuals          ← getter: game.ts:56
              │     visualState(interpreter, visual) ← utils.ts:98 (por visual, por frame)
              │       invoca image(), text(), textColor() si existen (lookupMethod)
              │       send('position'), send('round'), lee x/y
              │       lee message/messageTime (campos puestos por game.say)
              │   positionToPixels() (y invertida: Wollok tiene y hacia arriba)
              │   drawImage() (ancla abajo-izquierda), drawText(), junta mensajes
              └─ dibuja los globos de mensajes al final

p5.keyPressed / keyReleased / mouseClicked / doubleClicked   sketch.ts:58-85
  → game.queueXxxEvent() → queueEvent() → io.queueEvent(...) en Wollok
  (se procesan en el próximo flushEvents)
```

Puntos clave:
- **Todo el estado se re-extrae del intérprete en cada frame**; no hay caché. `game.visuals` hace ~5 llamadas al intérprete por visual por frame.
- El tiempo de "draw" medido con `performance.mark('draw-*')` incluye la extracción de estado del intérprete, no solo el dibujo en canvas.

### SocketGame (intérprete en wollok-ts-cli, Node)

```
wollok-ts-cli/src/game.ts
  setInterval(17ms):
    interpreter.send('flushEvents', game, elapsed)
    draw(): io.emit('visuals', getVisuals(...))   ← usa visualState() importado de
            io.emit('sounds',  getSounds(...))       'wollok-web-tools/dist/game/utils.js'

browser: SocketGame                                   game.ts:95
  socket.on('board'|'visuals'|'sounds') → guarda los arrays tal cual (JSON)
  p5.draw → step() → flushEvents() es no-op → render() con los últimos visuals recibidos
  teclado/mouse → socket.emit('keyPressed', ...) → el server encola en Wollok
```

Puntos clave:
- **`visualState()` de este repo es el contrato del socket**: el CLI lo importa de `dist/game/utils.js` y serializa el resultado. Si se agregan campos opcionales a `VisualState`, viajan solos por el socket sin cambios en el cliente.
- El CLI local (`../wollok-ts-cli`) depende de `file:../wollok-web-tools`, **no** de `-3d`. Para probar 3D vía socket hay que buildear esta rama y apuntar/linkear el CLI a ella (sin modificar código del CLI). Además, ese CLI importa funciones (`buildClickEvent`, `isMouseEnabled`, `mouseImage`, …) que no existen en `upstream/main`: está desalineado con esta base. Para la maqueta conviene **probar primero solo con LocalGame**.
- Server (≈60 Hz por setInterval) y cliente (rAF de p5) están desacoplados: el cliente redibuja el último snapshot.

---

## 2. Redondeo de posición y extensión de `VisualState`

### Dónde se redondea

1. **`utils.ts:103` `visualState()`** — `interpreter.send('round', position)` y lee los campos `x`/`y` del resultado. Es el único redondeo de posición de visuales, y aplica a LocalGame y a SocketGame (vía CLI).
2. `utils.ts:122-123` y `game.ts:139-140` — redondean el **tamaño del tablero** (no las posiciones).
3. En wollok-ts (solo como referencia, no se toca): `getObjectsIn` nativo redondea con `Math.round`, y `game.onSameCell` compara `position.round()`. O sea, **la celda de un visual es `round(position)` en todo el ecosistema**, y el diseño propuesto es consistente con eso.

Nota: hoy `visualState` lee `roundedPosition.get('x')` (el campo), lo que funciona porque `round()` devuelve un `Position` con campos. Una posición sin redondear puede ser un posicionable custom sin campos `x`/`y` (p. ej. posiciones con `x()` calculado), así que **para la cámara hay que usar `interpreter.send('x', position)`**, no `get('x')`.

### Problema: `invokeMethod` solo sirve para strings

`invokeMethod` (`utils.ts:10`) devuelve `.innerString`. Para `cameraAngle()` (Number) e `isWall()` (Boolean) devolvería `undefined`. Hay que generalizar sin cambiar su comportamiento actual:

```ts
function invokeOptional(interpreter, visual, method): RuntimeObject | undefined {
  const m = visual.module.lookupMethod(method, 0)
  return m && interpreter.invoke(m, visual)
}
// invokeMethod queda igual, implementado como invokeOptional(...)?.innerString
```

### Extensión propuesta (todos los campos opcionales)

```ts
export interface VisualState {
  image?: string
  position: Position          // sigue redondeada: NO cambia para nadie
  message?: string
  messageTime?: number
  text?: string
  textColor?: string
  // --- 3D (opt-in) ---
  cameraAngle?: number        // presente sólo si el visual define cameraAngle()
  exactPosition?: Position    // sólo para la cámara (presente sii cameraAngle)
  isWall?: boolean            // presente sólo si el visual define isWall()
}
```

Por qué así y no "cambiar `position` a sin redondear":
- `position` redondeada es lo que dibuja el 2D, y es lo que el CLI ya serializa; cambiarla alteraría juegos existentes (visuales que se mueven con decimales se verían "deslizándose").
- Los campos nuevos son `undefined` en juegos 2D → el JSON del socket queda idéntico (las claves `undefined` no se serializan) y el render 2D no se entera.
- `exactPosition` solo para la cámara mantiene el costo bajo (dos `send` extra sobre un único visual).

Costo extra en el intérprete por frame: dos `lookupMethod` por visual (barato, es búsqueda en el módulo) + una invocación de `isWall()` por cada pared. En un laberinto de ~100 paredes, ~+20% sobre lo que ya hace `visualState`. Medible con los `performance.mark` existentes.

---

## 3. p5: franjas de 1px y costo por frame

### ¿Se puede? Sí.

`p5.prototype.image(img, dx, dy, dWidth, dHeight, sx, sy, sWidth, sHeight)` (p5 1.11.0) termina en `Renderer2D.image` → `drawingContext.drawImage(cnv, sx, sy, sw, sh, dx, dy, dw, dh)`, el `drawImage` de 9 argumentos de Canvas 2D. Una franja de pared es:

```ts
sketch.image(tex, colX, top, 1, lineHeight, texX, 0, 1, tex.height)
```

Verificado en `node_modules/p5/lib/p5.js` (≈líneas 95536 y 69872). Detalles relevantes:
- El paquete usa `lib/p5.min.js`, donde el Friendly Error System (`_validateParameters('image', …)`) está **eliminado**: el overhead de p5 por llamada es chico (unos cálculos de modo/fit + `drawImage`).
- Para GIFs, `image()` llama `_animateGif` en cada llamada (está limitado por tiempo, no avanza 600 frames, pero suma costo). Si llamamos `drawingContext.drawImage` directo, **los GIFs no se animan**.
- **No usar `tint()` para sombrear por distancia**: con tint, p5 genera un canvas teñido de la imagen (`_getTintedImageCanvas`) en cada llamada → carísimo. Sombrear con un `rect` negro semitransparente por columna, o `drawingContext.globalAlpha`/`filter` una sola vez por tipo de cara.
- Con `imageSmoothingEnabled` (default de p5) las franjas de 1px escaladas pueden sangrar columnas vecinas de la textura. Para estética Wolfenstein: `sketch.noSmooth()` **solo en modo 3D** (y restaurar con `smooth()` si se vuelve a 2D).
- `pixelDensity` (pantallas retina): p5 escala el contexto, así que las coordenadas siguen siendo en px lógicos; el costo de rasterizado se multiplica por la densidad². Considerar `pixelDensity(1)` en modo 3D.

### Estimación para 600×450

| Trabajo por frame | Cantidad | Costo estimado |
|---|---|---|
| DDA (un rayo por columna) | 600 rayos × ~5–25 pasos | < 0.3 ms (aritmética pura) |
| Techo + piso | 2 `rect` | despreciable |
| Franjas de pared | 600 `drawImage` | ~1–3 ms (GPU canvas, desktop) |
| Sombreado lado/distancia | 0–600 `rect` | ~0.5–1 ms (o 0 si se agrupa) |
| Sprites (billboards) | N sprites × columnas visibles | depende; 10 sprites a media pantalla ≈ +1000 `drawImage` |
| **Extracción de estado del intérprete** | 5–7 llamadas × visual | **probablemente el cuello de botella** en mapas grandes |

Presupuesto a 60 fps: 16.6 ms. El dibujo cabe holgado; el riesgo real es el intérprete (que hoy ya corre cada frame) y los sprites grandes en primer plano.

### Estrategia de rendimiento

1. **Núcleo puro sin p5**: el raycaster devuelve un array de "columnas" (`{x, top, height, texture, texX, shade}`) y de "franjas de sprite"; el adaptador p5 solo las dibuja. Permite testear y medir aparte.
2. **Grilla de paredes** como `Map<string, string>` (o array denso `width×height`) construida **una vez por frame** a partir de `game.visuals` (no consultar al intérprete durante el raycast).
3. **Resolución horizontal configurable** (`columnWidth = 1 | 2 | 4`): con 2px de ancho se hace la mitad de rayos y `drawImage`. Arrancar en 1, bajar si hace falta.
4. **Z-buffer por columna** (distancia perpendicular) para ocluir sprites: los sprites se dibujan por franjas solo en columnas donde están delante de la pared. Optimización: si un sprite no está ocluido en ninguna columna, dibujarlo con **un solo** `image()`.
5. Usar `sketch.image()` (no `drawingContext` directo) en la primera versión para conservar GIFs y el fallback de p5; pasar a `drawImage` directo solo si el profiling lo justifica.
6. `noSmooth()` y opcionalmente `pixelDensity(1)` mientras el 3D está activo.
7. Medir con `performance.mark('raycast-*')` al estilo de los marks existentes.

---

## 4. Estructura de archivos y punto de enganche

```
src/game/
  raycaster.ts        NUEVO  núcleo puro (sin p5, sin wollok-ts): tipos + castRays + projectSprites
  render3d.ts         NUEVO  adaptador p5: dibuja techo/piso, columnas y sprites; fallback de imagen
  utils.ts            CAMBIO VisualState + campos opcionales; invokeOptional; visualState extendido
  render.ts           CAMBIO render() decide 2D vs 3D (un `if` al principio)
test/game/
  raycaster.spec.ts   NUEVO  tests unitarios del núcleo (mocha + chai, como los existentes)
  visual-state.spec.ts NUEVO tests de visualState con intérprete real (patrón de game-events.spec.ts)
example/
  raycaster.txt + raycaster.html/js  NUEVO  laberinto de ejemplo en Wollok (ver riesgos)
```

### `raycaster.ts` (puro, testeable)

```ts
export interface Camera { x: number; y: number; angleDeg: number; fovDeg: number }
export interface WallMap { width: number; height: number; wallAt(cx: number, cy: number): string | undefined }
export interface Sprite { x: number; y: number; image: string }

export interface WallColumn { screenX: number; distance: number; texture: string; texX: number /*0..1*/; side: 'x' | 'y' }
export interface SpriteSlice { image: string; screenX: number; width: number; texX0: number; texX1: number; distance: number }

export function buildWallMap(visuals: VisualState[], board: BoardState): WallMap
export function findCamera(visuals: VisualState[]): VisualState | undefined
export function castRays(camera: Camera, map: WallMap, screenWidth: number, columnWidth?: number): WallColumn[]
export function projectSprites(camera: Camera, sprites: Sprite[], zBuffer: number[], screenWidth: number): SpriteSlice[]
```

Convenciones geométricas (a fijar en tests):
- Mundo Wollok: x a la derecha, **y hacia arriba**. `cameraAngle` en grados, 0° = +x (este), 90° = +y (norte), antihorario (convención matemática). Dirección `(cos a, sin a)`; vector "derecha" del plano de cámara `(sin a, -cos a)` → evita el espejado típico al pasar de y-abajo a y-arriba.
- Celdas: la celda `(i, j)` cubre `[i-0.5, i+0.5) × [j-0.5, j+0.5)`, de modo que `floor(x + 0.5) == round(x)` coincide con `onSameCell`/`getObjectsIn`. El DDA trabaja en coordenadas desplazadas `u = x + 0.5`.
- Fuera del tablero = pared sólida implícita (corta el rayo; evita loops infinitos y "ver el vacío").
- Distancia perpendicular (no euclídea) para evitar fish-eye.
- `texX` invertido según cara para que las texturas no aparezcan espejadas.

Tests unitarios que cubre: cámara en pasillo mirando a una pared a distancia conocida, cada uno de los 4 ejes, ángulos 0/90/180/270 sin división por cero (rayos paralelos a un eje), cámara pegada a pared, tablero sin paredes (corta en borde), sprite detrás de pared (ocluido), sprite detrás de la cámara (descartado).

### Enganche en `render()`

```ts
function render(game: Game, sketch: p5, images: Map<string, p5.Image>) {
  const visuals = game.visuals                 // una sola extracción por frame
  const camera = findCamera(visuals)
  if (camera) return render3d(sketch, game.board, visuals, camera, images)
  // ... render 2D actual sin cambios, iterando `visuals`
}
```

- `step()`, `sketch.ts`, `game.ts` y el flujo de eventos **no cambian**. El teclado sigue llegando a Wollok igual.
- El único cambio en el camino 2D es leer `game.visuals` una vez en una variable local (ya se leía una vez; es refactor neutro).
- El modo es por frame: si el visual cámara se quita (`removeVisual`), se vuelve al 2D automáticamente (útil para un "mapa" con tecla). Hay que restaurar `smooth()` al volver.

---

## 5. Revisión del diseño propuesto

En general **el diseño es sólido y encaja con el renderer**: usa la misma convención "método opcional" que `image()`/`text()`, mantiene la lógica en Wollok y no requiere tocar wollok-ts ni el stdlib. Ajustes que propongo:

1. **"Exactamente un visual con `cameraAngle()`"** → definir qué pasa si hay más de uno: usar el primero en orden de `game.visuals` y `console.warn` una vez. Cero cámaras = 2D. No tirar error (rompería el juego por un detalle de render).
2. **La cámara no se dibuja como sprite** (aunque tenga `image()`); su `image()` podría reservarse para un HUD/arma en el futuro.
3. **Sprites en posición redondeada (v1)**: con `position` redondeada los enemigos "saltan" de celda en celda. Es consistente con la grilla y suficiente para la maqueta; si se quiere movimiento suave de sprites, extender `exactPosition` a todos los visuales en 3D (costo: 2 `send` por visual).
4. **`isWall()` se evalúa cada frame**. Es lo correcto (paredes que aparecen/desaparecen, puertas), pero es costo de intérprete. No cachear en la v1; medir.
5. **Pared sin `image()`** → color sólido (gris) en vez de wko.png estirada. Imagen no encontrada → la misma `DEFAULT_IMAGE` que el 2D (coherente con el fix reciente de "image not found").
6. **FOV**: fijo en 66° (clásico) para la v1; opcionalmente `cameraFov()` con la misma convención.
7. **Techo/piso**: colores planos por defecto. `boardGround`/`ground` no tienen sentido directo en 3D; decisión abierta.
8. **Mouse en 3D**: `pixelsToPosition` no tiene sentido sobre la proyección. Propongo que en 3D los clics se sigan encolando tal cual (comportamiento sin cambios, aunque la posición sea "rara") o directamente documentar que no se soportan. No cambiar `sketch.ts` en la v1.
9. **Movimiento continuo en Wollok**: es posible con lo que ya hay (`onPressDo` + `onReleaseDo` para marcar teclas apretadas, `onTick` cada ~16–30 ms para avanzar). La colisión se resuelve en Wollok con `game.getObjectsIn(nuevaPos)` (que redondea igual que el raycaster). Conviene que el ejemplo muestre este patrón.

---

## 6. Riesgos y decisiones abiertas

### Riesgos
- **Rendimiento del intérprete** (no del canvas): `game.visuals` se re-evalúa cada frame con varias invocaciones por visual. Un laberinto grande (cientos de paredes) puede bajar los fps en LocalGame. Mitigación: medir primero; si molesta, discutir con upstream una caché o paredes estáticas.
- **`onTick` a alta frecuencia** para movimiento suave: el scheduler de Wollok corre en `flushEvents`, atado al frame rate de p5; a <60 fps el movimiento se vuelve irregular si la lógica asume pasos fijos.
- **Precisión de punto flotante en Wollok**: `cameraAngle` se acumula con sumas (p. ej. `+ 5`); usar `% 360` en Wollok o normalizar en TS. Normalizar siempre en TS.
- **Signo del ángulo / espejado**: el error clásico al pasar de y-abajo (pantalla) a y-arriba (Wollok). Mitigado con tests de los 4 ejes.
- **GIFs**: solo se animan si se dibuja con `sketch.image()`.
- **Retina / `pixelDensity`**: multiplica el costo de rasterizado.
- **SocketGame**: depende de que el CLI use el `utils.js` de esta rama; el CLI local está desalineado con upstream (importa funciones de mouse que no existen acá). No es un riesgo para la maqueta si se valida con LocalGame.
- **Mensajes (`game.say`)**: en 3D no hay una posición en pantalla natural para el globo.
- **Compatibilidad**: un juego 2D existente que casualmente tenga un método `cameraAngle()` o `isWall()` cambiaría de comportamiento. Riesgo bajo, pero conviene elegir nombres poco ambiguos o documentarlos.

### Decisiones abiertas
1. ¿Más de una cámara: primera + warning, o error?
2. ¿Sprites con posición exacta (suave) o redondeada (v1)?
3. ¿FOV fijo o `cameraFov()` opcional?
4. Techo/piso: ¿colores fijos, configurables (`ceilingColor()`/`floorColor()` en la cámara), o texturizados?
5. ¿Qué hacer con `game.say` en 3D: overlay fijo abajo, globo sobre el sprite, o nada?
6. ¿Mouse en 3D: ignorar o mapear a la celda apuntada por el rayo central?
7. ¿Paredes sin imagen: color sólido o `DEFAULT_IMAGE`?
8. ¿`noSmooth()` (pixel-art) por defecto en 3D?
9. ¿Soporte SocketGame en la maqueta, o solo LocalGame?
10. ¿Minimapa 2D superpuesto (fácil de agregar y muy útil para depurar)?

### Próximos pasos propuestos
1. `raycaster.ts` + `raycaster.spec.ts` (TDD del núcleo, sin tocar nada existente).
2. Extender `VisualState`/`visualState` con tests que verifiquen que un juego 2D produce exactamente el mismo objeto que antes.
3. `render3d.ts` + `if` en `render()`.
4. Ejemplo Wollok de laberinto en `example/` y medición con `performance.measure`.

---

## Etapa 1 — implementada

Archivos: `src/game/raycaster.ts` (núcleo puro), `src/game/render3d.ts` (adaptador p5), `src/game/utils.ts`
(`invokeOptional`, campos 3D de `VisualState`, caché de paredes), `src/game/render.ts` (un `if` al principio de
`render()`), `test/game/raycaster.spec.ts`, `test/game/visual-state.spec.ts`.

### Limitaciones conocidas

- **Las paredes se asumen estáticas.** El `VisualState` de un visual con `isWall() == true` se reusa durante
  `WALL_CACHE_TTL_MS` (500 ms) sin consultar al intérprete. Si una pared cambia de imagen, se mueve, deja de ser
  pared o dice algo (`game.say`), el cambio tarda hasta 500 ms en verse. Una pared que se quita con `removeVisual`
  desaparece en el acto (deja de estar en `game.visuals`). La caché aplica también al CLI si se compila contra esta
  versión (solo afecta a juegos que definen `isWall()`).
- Sprites en posición redondeada (saltan de celda en celda). Sin niebla sobre sprites (requeriría `tint()`).
- Los clics se siguen encolando con la posición 2D (sin sentido en 3D); el demo los usa solo para disparar.
- Probado con LocalGame y con wollok-ts-cli (SocketGame) en la rama `feature/raycasting-3d` del CLI.

### Mediciones (Chrome headless, demo de 109 visuales, canvas 640x480, promedios por frame)

| Escenario | update | draw (incluye extraer estado) | raycast total / solo cálculo |
|---|---|---|---|
| 2D sin caché (código original) | 3.2 ms | 14.5 ms | — |
| 2D sin caché (TTL = 0, mismo build) | 2.4 ms | 11–12 ms | — |
| 2D con caché | 2.7 ms | 2.2 ms | — |
| 3D quieto | 2.6 ms | 3.3 ms | 1.5 / 0.1 ms |
| 3D girando | 4.1 ms | 4.4 ms | 2.6 / 0.1 ms |
| 3D caminando (colisiones en Wollok) | 8.1 ms | 3.5 ms | 1.8 / 0.1 ms |

En todos los casos ~60 fps. El cuello de botella restante es la lógica de juego en Wollok (`flushEvents`).

## Mouse look (Pointer Lock)

- `render3d.ts` expone `isView3DActive(sketch)` (se actualiza en cada frame) y `hasPointerLock(sketch)`.
- `sketch.ts`: en `setup` registra un `click` en el canvas (pide el lock solo si el 3D está activo y no hay lock)
  y un `mousemove` en `document` (acumula `movementX` solo con el lock). En `draw`, antes de `game.step`, encola
  un único `['mouselook', dx]` por frame si hubo movimiento; después del step, si el juego volvió a 2D con el lock
  tomado, lo suelta. `remove` quita los listeners y suelta el lock.
- `mouseLook.ts`: acumulador puro, recorta cada `take()` a ±200 px.
- `Game.queueMouseLookEvent(dx)`: LocalGame encola en Wollok; SocketGame emite `mouselook` por el socket
  (el servidor, por ejemplo wollok-ts-cli, tiene que escucharlo y encolar `buildMouseLookEvent`).
- El demo gira 0.12°/px (mouse a la derecha = giro horario) y dispara con `game.onClickDo`.

Limitaciones:
- El click que captura el mouse también dispara (todo click encola `mouseclick`, como en 2D).
- El recorte a ±200 px no filtra un salto menor a 200: en Chrome sobre X11, con input sintético, el primer
  `movementX` después del lock llegó a -194 (Chrome lleva el puntero al centro de la ventana al capturarlo).
  No se probó con un mouse físico; si el salto aparece, conviene descartar el primer evento después de cada lock.

## Juegos más grandes (Comando Wollok 3D, mapa de 48x40)

Agregados al contrato (todos opcionales; los juegos 2D siguen produciendo el mismo `VisualState`):

- `isSprite()`: el visual viaja con `exactPosition` y se dibuja en su posición exacta (enemigos que se mueven suave).
- `isHud()`: el visual se dibuja sobre la vista 3D como en 2D (barra de estado, números, cara).
- `hudHeight()` en la cámara: celdas inferiores reservadas para el HUD; la vista 3D y el arma se dibujan arriba.
- Caché de paredes: se refrescan como mucho 8 cada 16 ms, y solo se descartan las que dejaron de ser visuales.
  Con cientos de paredes un cambio puede tardar más de 500 ms en verse (quitar una pared es inmediato).
- Piso y techo se oscurecen hacia el horizonte; los sprites se oscurecen con la distancia (filtro del canvas).
- El aviso para capturar el mouse se muestra arriba, para no tapar el arma ni el HUD.

Lecciones de rendimiento del lado Wollok (medidas en el intérprete, ~20-50 µs por mensaje):
cada `onTick` cuesta en cada tick aunque no le toque correr, y cada `game.schedule` pendiente también;
`game.sound(...).play()` deja el sonido en el juego hasta que se le hace `stop()`; las cosas lejanas no
deberían ser visuales (agregarlas y quitarlas según la distancia); la IA tiene que repartirse por turnos.
