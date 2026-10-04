import p5 from 'p5'
import { pathToImage, write } from './render.js'
import { FOV_DEG, ProjectedSprite, Sprite, WallColumn, WallMap, buildWallMap, castRays, findCamera, projectSprites, projectionScale, zBufferFrom } from './raycaster.js'
import { BoardState, DEFAULT_IMAGE, VisualState, hexaToColor } from './utils.js'

// ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// OPTIONAL FIRST-PERSON VIEW (p5 adapter of raycaster.ts)
// It is enabled while a visual defines cameraAngle(). See DEMO-3D-README.md for the contract.
// ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const { floor, min, max } = Math

/** Screen pixels per ray: 1 or 2 */
export const COLUMN_WIDTH = 1
/** Draws a 2D map on the top-right corner, for debugging */
export const SHOW_MINIMAP = false

const DEFAULT_CEILING_COLOR = '2c2c34'
const DEFAULT_FLOOR_COLOR = '5a5650'
const WALL_COLOR = 'gray'
const Y_SIDE_SHADE = 0.35
const FOG_PER_UNIT = 0.06
const MAX_FOG = 0.65
const WEAPON_HEIGHT = 0.45
const HUD_TEXT_SIZE = 18
const HUD_MARGIN = 10

const POINTER_LOCK_HINT = 'Click para capturar el mouse (ESC para soltarlo)'

// Sketches whose last frame was drawn in 3D (they also have smoothing disabled)
const sketchesIn3D = new WeakSet<p5>()
let multipleCamerasWarned = false

/** Whether the last frame of this sketch was drawn in first person. Updated on every frame. */
export function isView3DActive(sketch: p5): boolean {
  return sketchesIn3D.has(sketch)
}

export function hasPointerLock(sketch: p5): boolean {
  return document.pointerLockElement === sketch.drawingContext.canvas
}

/**
 * Draws the first-person view if a visual defines cameraAngle().
 * Returns false (and leaves the canvas untouched) when there is no camera, so the 2D view is drawn.
 */
export function render3d(sketch: p5, board: BoardState, visuals: VisualState[], images: Map<string, p5.Image>): boolean {
  const camera = findCamera(visuals)
  if (!camera) {
    if (sketchesIn3D.delete(sketch)) sketch.smooth()
    return false
  }

  window.performance.mark('raycast-start')

  if (!sketchesIn3D.has(sketch)) {
    sketch.noSmooth()
    sketchesIn3D.add(sketch)
  }
  warnIfMultipleCameras(visuals, camera)

  const { width } = sketch
  const view = {
    x: camera.exactPosition?.x ?? camera.position.x,
    y: camera.exactPosition?.y ?? camera.position.y,
    angleDeg: camera.cameraAngle!,
    fovDeg: FOV_DEG,
  }
  const wallMap = buildWallMap(visuals, board)
  const columns = castRays(view, wallMap, width, COLUMN_WIDTH)
  const sprites = projectSprites(view, spritesOf(visuals, camera, images), zBufferFrom(columns, width), width)

  window.performance.mark('raycast-cast-end')

  const scale = projectionScale(width, FOV_DEG)
  drawCeilingAndFloor(sketch, camera)
  columns.forEach(column => drawWallColumn(sketch, column, scale, images))
  sprites.forEach(sprite => drawSprite(sketch, sprite, images))
  drawWeapon(sketch, camera, images)
  drawHud(sketch, camera)
  if (!hasPointerLock(sketch)) drawPointerLockHint(sketch)
  if (SHOW_MINIMAP) drawMinimap(sketch, wallMap, visuals, camera, view.x, view.y, view.angleDeg)

  window.performance.mark('raycast-end')
  window.performance.measure('raycast-cast', 'raycast-start', 'raycast-cast-end')
  window.performance.measure('raycast-start-to-end', 'raycast-start', 'raycast-end')
  return true
}

function warnIfMultipleCameras(visuals: VisualState[], camera: VisualState) {
  if (multipleCamerasWarned) return
  if (visuals.some(visual => visual !== camera && visual.cameraAngle !== undefined)) {
    multipleCamerasWarned = true
    // eslint-disable-next-line no-console
    console.warn('More than one visual defines cameraAngle(): using the first one as the camera')
  }
}

function imageOrDefault(images: Map<string, p5.Image>, path: string): p5.Image {
  return pathToImage(images, path) ?? images.get(DEFAULT_IMAGE)!
}

function spritesOf(visuals: VisualState[], camera: VisualState, images: Map<string, p5.Image>): Sprite[] {
  const sprites: Sprite[] = []
  for (const visual of visuals) {
    if (visual === camera || visual.isWall === true || visual.image === undefined) continue
    const image = imageOrDefault(images, visual.image)
    sprites.push({ x: visual.position.x, y: visual.position.y, image: visual.image, aspect: image.width / image.height })
  }
  return sprites
}

function drawCeilingAndFloor(sketch: p5, camera: VisualState) {
  const { width, height } = sketch
  sketch.noStroke()
  sketch.fill(hexaToColor(camera.ceilingColor ?? DEFAULT_CEILING_COLOR)!)
  sketch.rect(0, 0, width, height / 2)
  sketch.fill(hexaToColor(camera.floorColor ?? DEFAULT_FLOOR_COLOR)!)
  sketch.rect(0, height / 2, width, height - height / 2)
}

/**
 * Draws a vertical strip of an image. Strips taller than the screen (things very close to the camera)
 * only draw their visible part, instead of asking the canvas for a huge image.
 */
function drawStrip(sketch: p5, image: p5.Image, x: number, width: number, top: number, height: number, sourceX: number, sourceWidth: number) {
  const visibleTop = max(0, top)
  const visibleBottom = min(sketch.height, top + height)
  if (visibleBottom <= visibleTop) return
  const sourceY = (visibleTop - top) / height * image.height
  const sourceHeight = (visibleBottom - visibleTop) / height * image.height
  sketch.image(image, x, visibleTop, width, visibleBottom - visibleTop, sourceX, sourceY, sourceWidth, sourceHeight)
}

function drawWallColumn(sketch: p5, column: WallColumn, scale: number, images: Map<string, p5.Image>) {
  const { screenX, width, distance, wall, texX, side } = column
  const lineHeight = scale / distance
  const top = (sketch.height - lineHeight) / 2

  if (wall.image === undefined) {
    sketch.fill(WALL_COLOR)
    sketch.rect(screenX, max(0, top), width, min(sketch.height, lineHeight))
  } else {
    const texture = imageOrDefault(images, wall.image)
    const textureX = min(floor(texX * texture.width), texture.width - 1)
    drawStrip(sketch, texture, screenX, width, top, lineHeight, textureX, 1)
  }

  // No tint(): it creates a tinted copy of the image on every call. A translucent black rect is much cheaper.
  const fog = min(MAX_FOG, distance * FOG_PER_UNIT)
  const shade = 1 - (1 - fog) * (side === 'y' ? 1 - Y_SIDE_SHADE : 1)
  if (shade > 0.01) {
    sketch.fill(0, shade * 255)
    sketch.rect(screenX, max(0, top), width, min(sketch.height, lineHeight))
  }
}

function drawSprite(sketch: p5, sprite: ProjectedSprite, images: Map<string, p5.Image>) {
  const image = imageOrDefault(images, sprite.image)
  // Sprites are 1 unit tall and lay on the floor, like the walls
  const top = (sketch.height - sprite.height) / 2
  // A sprite that is not occluded at all is a single run: a single image() call
  for (const { x0, x1 } of sprite.runs) {
    const u0 = max(0, (x0 - sprite.screenX) / sprite.width)
    const u1 = min(1, (x1 - sprite.screenX) / sprite.width)
    drawStrip(sketch, image, x0, x1 - x0, top, sprite.height, u0 * image.width, (u1 - u0) * image.width)
  }
}

function drawWeapon(sketch: p5, camera: VisualState, images: Map<string, p5.Image>) {
  if (camera.image === undefined) return
  const weapon = imageOrDefault(images, camera.image)
  const height = sketch.height * WEAPON_HEIGHT
  const width = weapon.width * height / weapon.height
  sketch.image(weapon, (sketch.width - width) / 2, sketch.height - height, width, height)
}

function drawHud(sketch: p5, camera: VisualState) {
  const color = hexaToColor(camera.textColor) ?? 'white'
  if (camera.text)
    write(sketch, {
      text: camera.text, color, size: HUD_TEXT_SIZE,
      position: { x: HUD_MARGIN, y: sketch.height - HUD_MARGIN },
      horizAlign: sketch.LEFT, vertAlign: sketch.BOTTOM,
    })

  if (camera.message && camera.messageTime! > sketch.millis()) {
    sketch.noStroke()
    sketch.fill(0, 160)
    sketch.rect(0, HUD_MARGIN, sketch.width, HUD_TEXT_SIZE + 2 * HUD_MARGIN)
    write(sketch, {
      text: camera.message, color: 'white', size: HUD_TEXT_SIZE,
      position: { x: sketch.width / 2, y: 2 * HUD_MARGIN + HUD_TEXT_SIZE / 2 },
    })
  }
}

function drawPointerLockHint(sketch: p5) {
  // Centered, one line above the HUD so they do not overlap
  const y = sketch.height - 3 * HUD_MARGIN - HUD_TEXT_SIZE * 1.5
  sketch.noStroke()
  sketch.fill(0, 160)
  sketch.rect(0, y - HUD_TEXT_SIZE, sketch.width, 2 * HUD_TEXT_SIZE)
  write(sketch, { text: POINTER_LOCK_HINT, color: 'white', size: HUD_TEXT_SIZE * 0.8, position: { x: sketch.width / 2, y } })
}

function drawMinimap(sketch: p5, wallMap: WallMap, visuals: VisualState[], camera: VisualState, x: number, y: number, angleDeg: number) {
  const cell = 6
  const left = sketch.width - wallMap.width * cell - HUD_MARGIN
  const toScreen = (wx: number, wy: number) => ({ sx: left + (wx + 0.5) * cell, sy: HUD_MARGIN + (wallMap.height - 0.5 - wy) * cell })

  sketch.noStroke()
  sketch.fill(0, 120)
  sketch.rect(left, HUD_MARGIN, wallMap.width * cell, wallMap.height * cell)
  sketch.fill(200)
  for (let cx = 0; cx < wallMap.width; cx++)
    for (let cy = 0; cy < wallMap.height; cy++)
      if (wallMap.wallAt(cx, cy)) {
        const { sx, sy } = toScreen(cx, cy)
        sketch.rect(sx - cell / 2, sy - cell / 2, cell, cell)
      }

  sketch.fill('red')
  visuals
    .filter(visual => visual !== camera && visual.isWall !== true)
    .forEach(visual => {
      const { sx, sy } = toScreen(visual.position.x, visual.position.y)
      sketch.circle(sx, sy, cell * 0.8)
    })

  const { sx, sy } = toScreen(x, y)
  const angle = angleDeg * Math.PI / 180
  sketch.stroke('yellow')
  sketch.line(sx, sy, sx + Math.cos(angle) * cell * 2, sy - Math.sin(angle) * cell * 2)
  sketch.noStroke()
  sketch.fill('yellow')
  sketch.circle(sx, sy, cell)
}