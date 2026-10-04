// ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// RAYCASTER (pure core of the optional first-person view, no p5 nor wollok-ts here)
//
// Conventions:
// - Wollok world: x grows to the right, y grows UP.
// - Camera angle in degrees: 0 = +x (east), 90 = +y (north), counterclockwise.
//   Direction (cos a, sin a), right vector of the camera plane (sin a, -cos a).
// - Cell (i, j) covers [i-0.5, i+0.5) x [j-0.5, j+0.5), same as game.onSameCell / getObjectsIn (round).
//   The DDA works on coordinates shifted by +0.5, where cell (i, j) covers [i, i+1) x [j, j+1).
// - Distances are perpendicular to the camera plane (no fish-eye).
// - Walls are 1 unit tall; a unit at distance d is projectionScale / d pixels tall and wide.
// - Outside the board there is an implicit solid wall.
// ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════

import type { BoardState, VisualState } from './utils.js'

const { cos, sin, tan, floor, ceil, abs, round, min, max, PI } = Math

export const FOV_DEG = 66

const MIN_DISTANCE = 1e-6
const NEAR_PLANE = 0.05

export interface Camera {
  x: number
  y: number
  angleDeg: number
  fovDeg: number
}

export interface Wall {
  image?: string
}

/** Implicit wall outside the board. It has no image, so it is drawn as a solid color. */
export const BOUNDARY_WALL: Wall = Object.freeze({})

export interface WallMap {
  width: number
  height: number
  wallAt(cx: number, cy: number): Wall | undefined
}

export interface Sprite {
  x: number
  y: number
  image: string
  /** width / height of the image */
  aspect: number
}

export interface WallColumn {
  screenX: number
  width: number
  distance: number
  wall: Wall
  /** horizontal texture coordinate in [0, 1], left to right as seen by the camera */
  texX: number
  side: 'x' | 'y'
}

/** A contiguous range of visible screen pixels [x0, x1) */
export interface SpriteRun {
  x0: number
  x1: number
}

export interface ProjectedSprite {
  image: string
  distance: number
  screenX: number
  width: number
  height: number
  runs: SpriteRun[]
}

export function normalizeAngle(angleDeg: number): number {
  const normalized = (angleDeg % 360 + 360) % 360
  return normalized === 360 ? 0 : normalized
}

/** Pixels that a 1 unit object takes at distance 1 */
export function projectionScale(screenWidth: number, fovDeg: number): number {
  return screenWidth / (2 * tan(fovDeg * PI / 360))
}

export function findCamera(visuals: VisualState[]): VisualState | undefined {
  return visuals.find(visual => visual.cameraAngle !== undefined)
}

export function buildWallMap(visuals: VisualState[], board: BoardState): WallMap {
  const width = round(board.width)
  const height = round(board.height)
  const cells: (Wall | undefined)[] = new Array(width * height)
  const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < width && cy < height

  for (const visual of visuals) {
    if (visual.isWall !== true) continue
    const cx = round(visual.position.x)
    const cy = round(visual.position.y)
    // the last one wins, as in 2D where it is drawn on top
    if (inside(cx, cy)) cells[cy * width + cx] = { image: visual.image }
  }

  return {
    width,
    height,
    wallAt: (cx, cy) => inside(cx, cy) ? cells[cy * width + cx] : BOUNDARY_WALL,
  }
}

function cameraVectors(camera: Camera) {
  const angle = normalizeAngle(camera.angleDeg) * PI / 180
  const dirX = cos(angle)
  const dirY = sin(angle)
  return { dirX, dirY, rightX: dirY, rightY: -dirX, tanHalfFov: tan(camera.fovDeg * PI / 360) }
}

export function castRays(camera: Camera, map: WallMap, screenWidth: number, columnWidth = 1): WallColumn[] {
  const { dirX, dirY, rightX, rightY, tanHalfFov } = cameraVectors(camera)
  const posX = camera.x + 0.5
  const posY = camera.y + 0.5
  const columns: WallColumn[] = []

  for (let screenX = 0; screenX < screenWidth; screenX += columnWidth) {
    const width = min(columnWidth, screenWidth - screenX)
    // -1 at the left border of the screen, +1 at the right one
    const cameraX = 2 * (screenX + width / 2) / screenWidth - 1
    const rayX = dirX + rightX * tanHalfFov * cameraX
    const rayY = dirY + rightY * tanHalfFov * cameraX

    let mapX = floor(posX)
    let mapY = floor(posY)
    const deltaX = rayX === 0 ? Infinity : abs(1 / rayX)
    const deltaY = rayY === 0 ? Infinity : abs(1 / rayY)
    const stepX = rayX < 0 ? -1 : 1
    const stepY = rayY < 0 ? -1 : 1
    let sideDistX = rayX < 0 ? (posX - mapX) * deltaX : (mapX + 1 - posX) * deltaX
    let sideDistY = rayY < 0 ? (posY - mapY) * deltaY : (mapY + 1 - posY) * deltaY
    let side: 'x' | 'y' = 'x'
    let wall: Wall | undefined

    // The camera cell is never checked, so standing on a wall does not blind the camera.
    // Every ray ends: outside the board there is always a wall.
    while (!wall) {
      if (sideDistX < sideDistY) {
        sideDistX += deltaX
        mapX += stepX
        side = 'x'
      } else {
        sideDistY += deltaY
        mapY += stepY
        side = 'y'
      }
      wall = map.wallAt(mapX, mapY)
    }

    const distance = max(MIN_DISTANCE, side === 'x' ? sideDistX - deltaX : sideDistY - deltaY)

    // Where the wall was hit, along the face. Flipped so that the texture always reads left to right
    // as seen by the camera (looking east the left is north, so y must decrease along the face).
    const hit = side === 'x' ? posY + distance * rayY : posX + distance * rayX
    const fraction = hit - floor(hit)
    const flipped = side === 'x' ? rayX > 0 : rayY < 0
    const texX = flipped ? 1 - fraction : fraction

    columns.push({ screenX, width, distance, wall, texX, side })
  }

  return columns
}

/** Distance to the nearest wall for every screen pixel column */
export function zBufferFrom(columns: WallColumn[], screenWidth: number): Float64Array {
  const zBuffer = new Float64Array(screenWidth).fill(Infinity)
  for (const { screenX, width, distance } of columns)
    zBuffer.fill(distance, screenX, screenX + width)
  return zBuffer
}

/**
 * Billboards: sprites face the camera, are 1 unit tall and lay on the floor.
 * Only the screen columns where the sprite is in front of the walls are kept.
 * The result is sorted from far to near (painter's algorithm).
 */
export function projectSprites(camera: Camera, sprites: Sprite[], zBuffer: ArrayLike<number>, screenWidth: number): ProjectedSprite[] {
  const { dirX, dirY, rightX, rightY } = cameraVectors(camera)
  const scale = projectionScale(screenWidth, camera.fovDeg)
  const projected: ProjectedSprite[] = []

  for (const sprite of sprites) {
    const dx = sprite.x - camera.x
    const dy = sprite.y - camera.y
    const distance = dx * dirX + dy * dirY
    if (distance <= NEAR_PLANE) continue

    const lateral = dx * rightX + dy * rightY
    const height = scale / distance
    const width = height * sprite.aspect
    const screenX = screenWidth / 2 + lateral * scale / distance - width / 2

    const runs: SpriteRun[] = []
    let runStart = -1
    const first = max(0, floor(screenX))
    const last = min(screenWidth, ceil(screenX + width))
    for (let x = first; x <= last; x++) {
      const visible = x < last && distance < zBuffer[x]
      if (visible && runStart < 0) runStart = x
      if (!visible && runStart >= 0) {
        runs.push({ x0: runStart, x1: x })
        runStart = -1
      }
    }

    if (runs.length) projected.push({ image: sprite.image, distance, screenX, width, height, runs })
  }

  return projected.sort((a, b) => b.distance - a.distance)
}