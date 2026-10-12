# Demo para el modo 3D (raycasting) de Wollok Game

Juego "Comando Wollok 3D" escrito **solo en Wollok** (sin tocar el stdlib ni wollok-ts), pensado como
caso de prueba del renderer 3D que se va a prototipar en `wollok-web-tools`.

## Cómo instalarlo en el repo

Copiá **todo el contenido de `example/`** de este paquete dentro de la carpeta `example/` del repo
`wollok-web-tools` (junto a `pepita.txt`, `test.js`, `game.css`, etc.). No pisa nada.

```bash
npm run build
npm run test:game          # y abrí  http://127.0.0.1:8080/example/raycaster.html
```

Mientras el modo 3D no esté implementado, el demo se ve en 2D normal (vista desde arriba, 16x12 celdas
de 40px, un "tablero" de paredes y soldados). Eso también sirve de referencia visual del mapa.

## Controles

W/S avanzar/retroceder · A/D desplazarse lateral · flechas izq/der o **mouse** girar ·
ESPACIO o **click izquierdo** disparar.

El mouse se captura con un click sobre el juego (Pointer Lock) y se suelta con ESC; mientras no está
capturado se ve el aviso "Click para capturar el mouse (ESC para soltarlo)". El click que captura el mouse
también dispara.

## Contrato con el renderer (todo opcional, mismo patrón que `image()` / `text()`)

| Método Wollok | En qué visual | Qué hace el renderer |
|---|---|---|
| `cameraAngle()` → grados | `jugador` | Ese visual es la **cámara** y se activa la vista 3D. 0° = este (+x), 90° = norte (+y), antihorario |
| `position()` con decimales | `jugador` | Posición exacta de la cámara (NO redondeada). Celda `(i,j)` cubre `[i-0.5, i+0.5)` |
| `isWall()` → `true` | `Pared` | Se dibuja como pared texturizada con su `image()` |
| `image()` | resto de visuales | Sprite (billboard) escalado por distancia, base apoyada en el piso |
| `image()` | `jugador` (cámara) | Arma en pantalla (abajo al centro). Cambia a `armaFuego.png` 110 ms al disparar |
| `text()` / `textColor()` | `jugador` (cámara) | HUD: texto fijo abajo a la izquierda ("Vida: 100    Enemigos: 4" o "GAME OVER") |
| `game.say(...)` | `jugador` (cámara) | Mensaje superpuesto (opcional en v1) |
| `ceilingColor()` / `floorColor()` → hex sin `#` | `jugador` (cámara) | Colores planos de techo y piso |
| `hudHeight()` → celdas | cámara | Celdas de abajo reservadas para el HUD: la vista 3D, su horizonte y el arma quedan arriba |
| `isSprite()` → `true` | enemigos, proyectiles | Sprite dibujado en su posición **exacta** (se mueve suave). Sin esto, se dibuja centrado en su celda |
| `isHud()` → `true` | barra de estado, números, cara | Se dibuja encima de la vista 3D igual que en 2D (posición en celdas, imagen apoyada abajo a la izquierda) |

Eventos que el renderer encola (solo en modo 3D y solo LocalGame):

| Evento | Cuándo | Cómo se escucha en Wollok |
|---|---|---|
| `['mouselook', dx]` | Una vez por frame con el mouse capturado, si se movió. `dx` = píxeles horizontales (positivo = derecha), recortado a ±200 | `io.addEventHandler("mouselook", { dx => ... })` |
| `['mouseclick', posición]` | Cada click (igual que en 2D; la posición no tiene sentido en 3D) | `game.onClickDo({ posicion => ... })` |

Convenciones de la cámara: dirección `(cos a, sin a)`; "derecha" del plano de cámara `(sin a, -cos a)`.
Wollok tiene y hacia **arriba**; la fila 0 del texto del mapa es el norte.

## Assets (sizes y convenciones)

- `paredPiedra.png`, `paredAzul.png`: 64x64, tileables en horizontal, se estiran a la altura de pared.
- `soldado.png`: 128x128 con transparencia, soldado de frente, **ocupa toda la altura** (pies abajo).
- `soldadoCaido.png`: 128x128, el cuerpo ocupa solo el ~25% inferior (queda en el piso al escalar igual).
- `arma.png` / `armaFuego.png`: 256x256 con transparencia, contenido pegado al borde inferior.
- `disparo.wav`: sintetizado por código, sin samples de terceros.

## Qué se validó del lado Wollok (headless, contra el stdlib oficial actual)

0 problemas de linking/validación (salvo `shouldMatchFileExtension`: el `program` está en un `.wlk`, igual
que `pepita.txt`, el harness lo acepta). Simulación de gameplay completa, todo OK:
trigonometría vs `Math` (error máx 7e-6), movimiento continuo con colisiones, no atraviesa paredes,
giro, **misma velocidad a 60/30/20 fps (3.0 celdas/s)**, strafe relativo a la dirección, disparo geométrico
que respeta paredes y cooldown, IA con línea de visión, game over.

## Mediciones de costo del intérprete (importante para el renderer)

Medido con wollok-ts en Node (mismo motor JS que el browser), 109 visuales (104 paredes + 4 soldados + cámara):

| Operación | Costo |
|---|---|
| Extraer el estado de los 109 visuales (como hace `visualState`) | **~20 ms por frame** |
| `flushEvents` en reposo (2 ticks) | ~4 ms |
| `flushEvents` moviéndose (colisiones + trigonometría) | ~11 ms |
| Un tick de IA (1 soldado, línea de visión) | ~5 ms |
| Un disparo | ~1.7 ms |

Presupuesto a 60 fps: 16.6 ms. **El cuello de botella es leer ~109 visuales por frame, no el canvas.**
Las paredes no se mueven: si el renderer 3D las cachea (por id de visual, refrescando cuando cambia la cantidad
de visuales o cada tanto), la extracción baja a ~1 ms y el frame entra holgado.

Lecciones del lado Wollok (ya aplicadas en el demo): `Dictionary.containsKey` recorre las claves
(11 ms por consulta con 104 paredes) → se usa una lista plana con `List.get` (0.6 ms); las consultas al
intérprete cuestan ~50 µs c/u, así que la IA piensa un soldado por tick y el disparo se resuelve geométricamente.
