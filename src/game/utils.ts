import { GAME_MODULE, Id, Interpreter, RuntimeObject } from 'wollok-ts'

export const VALID_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif']
export const VALID_SOUND_EXTENSIONS = ['mp3', 'ogg', 'wav']

export const DEFAULT_IMAGE = 'wko.png'

const { round } = Math

function invokeOptional(interpreter: Interpreter, visual: RuntimeObject, method: string): RuntimeObject | undefined {
  const lookedUpMethod = visual.module.lookupMethod(method, 0)
  return lookedUpMethod && interpreter.invoke(lookedUpMethod, visual)!
}

function invokeMethod(interpreter: Interpreter, visual: RuntimeObject, method: string) {
  return invokeOptional(interpreter, visual, method)?.innerString
}

export function wKeyCode(keyName: string, keyCode: number): string { //These keyCodes correspond to http://keycode.info/
  if (keyCode >= 48 && keyCode <= 57) return `Digit${keyName}` //Numbers (non numpad)
  if (keyCode >= 65 && keyCode <= 90) return `Key${keyName.toUpperCase()}` //Letters
  if (keyCode === 18) return 'AltLeft'
  if (keyCode === 225) return 'AltRight'
  if (keyCode === 8) return 'Backspace'
  if (keyCode === 17) return 'Control'
  if (keyCode === 46) return 'Delete'
  if (keyCode >= 37 && keyCode <= 40) return keyName //Arrows
  if (keyCode === 13) return 'Enter'
  if (keyCode === 189) return 'Minus'
  if (keyCode === 187) return 'Plus'
  if (keyCode === 191) return 'Slash'
  if (keyCode === 32) return 'Space'
  if (keyCode === 16) return 'Shift'
  return '' //If an unknown key is pressed, a string should be returned
}

export function buildKeyPressEvent(interpreter: Interpreter, keyCode: string): RuntimeObject[] {
  return [
    interpreter.reify('keypress'),
    interpreter.reify(keyCode),
  ]
}

export function buildKeyReleaseEvent(interpreter: Interpreter, keyCode: string): RuntimeObject[] {
  return [
    interpreter.reify('keyrelease'),
    interpreter.reify(keyCode),
  ]
}

/** Mouse events understood by wollok.game (see `game.onClickDo`, `mouse` and `MouseButton`) */
export const MOUSE_EVENTS = [
  'mouseclick',
  'doubleclick',
  'rightclick',
  'mousemove',
  'leftpress',
  'leftrelease',
  'rightpress',
  'rightrelease',
] as const

export type MouseEventName = typeof MOUSE_EVENTS[number]

export type MouseButtonName = 'left' | 'right'

export function isMouseEvent(event: unknown): event is MouseEventName {
  return MOUSE_EVENTS.includes(event as MouseEventName)
}

export function buildMouseEvent(interpreter: Interpreter, event: MouseEventName, position: Position): RuntimeObject[] {
  return [
    interpreter.reify(event),
    wPosition(interpreter, position),
  ]
}

export function buildMouseClickedEvent(interpreter: Interpreter, position: Position): RuntimeObject[] {
  return buildMouseEvent(interpreter, 'mouseclick', position)
}

export function buildDoubleClickedEvent(interpreter: Interpreter, position: Position): RuntimeObject[] {
  return buildMouseEvent(interpreter, 'doubleclick', position)
}

function mouseObject(interpreter: Interpreter): RuntimeObject | undefined {
  return interpreter.evaluation.environment.getNodeOrUndefinedByFQN('wollok.game.mouse')
    ? interpreter.object('wollok.game.mouse')
    : undefined // older wollok-language versions without mouse support
}

/** Keeps `mouse.position()` in sync with the pointer, before queueing a mouse event */
export function updateMousePosition(interpreter: Interpreter, position: Position): void {
  const mouse = mouseObject(interpreter)
  if (mouse) interpreter.send('position', mouse, wPosition(interpreter, position))
}

/** Custom pointer image set with `mouse.image(...)`, or undefined to show the native pointer */
export function mouseImage(interpreter: Interpreter): string | undefined {
  return mouseObject(interpreter)?.get('image')?.innerString
}

export function buildMouseLookEvent(interpreter: Interpreter, dx: number): RuntimeObject[] {
  return [
    interpreter.reify('mouselook'),
    interpreter.reify(dx),
  ]
}

export function wPosition(interpreter: Interpreter, { x, y }: Position): RuntimeObject {
  return interpreter.send('at', interpreter.object('wollok.game.game'), interpreter.reify(x), interpreter.reify(y))!
}

export function pixelsToPosition(x: number, y: number, board: { width: number; height: number; cellSize: number }, canvasHeight: number): Position {
  const boardX = Math.floor(x / board.cellSize)
  const boardY = Math.floor((canvasHeight - y) / board.cellSize)
  return { x: Math.max(0, Math.min(boardX, board.width - 1)), y: Math.max(0, Math.min(boardY, board.height - 1)) }
}

export function positionToPixels(position: Position, canvasHeight: number, cellSize: number): Position {
  return { x: position.x * cellSize, y: canvasHeight - position.y * cellSize }
}

export interface VisualState {
  image?: string
  position: Position
  message?: string
  messageTime?: number
  text?: string
  textColor?: string
  textSize?: number
  // Optional first-person view (see raycaster.ts). Only present when the visual defines them.
  cameraAngle?: number
  exactPosition?: Position
  isWall?: boolean
  ceilingColor?: string
  floorColor?: string
  hudHeight?: number
  isSprite?: boolean
  isHud?: boolean
}
export interface Position {
  x: number
  y: number
}
export interface Asset {
  name: string
  url: string
}
export interface Resolution {
  width: number;
  height: number;
}

export function hexaToColor(textColor?: string): string | undefined { return !textColor ? undefined : '#' + textColor }

// Walls (visuals with isWall() == true) are assumed to be STATIC: their state is reused without asking the
// interpreter again, because reading hundreds of walls every frame does not fit in a 60 fps frame.
// A cached wall is refreshed after WALL_CACHE_TTL_MS, but at most WALL_REFRESHES_PER_WINDOW walls every
// WALL_REFRESH_WINDOW_MS, so big maps do not refresh all their walls in the same frame: with many walls, a change
// in a wall (image, position, message) can take longer than WALL_CACHE_TTL_MS to show. Removing it is immediate.
export const WALL_CACHE_TTL_MS = 500
export const WALL_REFRESHES_PER_WINDOW = 8
export const WALL_REFRESH_WINDOW_MS = 16

interface CachedWall { state: VisualState, expiresAt: number, lastSeen: number }

const wallCache = new Map<Id, CachedWall>()
let nextWallCacheSweep = 0
let refreshWindowStart = -Infinity
let refreshesInWindow = 0

export function clearWallCache(): void {
  wallCache.clear()
  nextWallCacheSweep = 0
  refreshWindowStart = -Infinity
  refreshesInWindow = 0
}

function sweepWallCache(now: number) {
  if (now < nextWallCacheSweep) return
  // Drops the walls that are no longer visuals: nobody asks for them anymore
  for (const [id, { lastSeen }] of wallCache) if (lastSeen + 4 * WALL_CACHE_TTL_MS <= now) wallCache.delete(id)
  nextWallCacheSweep = now + WALL_CACHE_TTL_MS
}

function takeWallRefresh(now: number): boolean {
  if (now - refreshWindowStart >= WALL_REFRESH_WINDOW_MS) {
    refreshWindowStart = now
    refreshesInWindow = 0
  }
  if (refreshesInWindow >= WALL_REFRESHES_PER_WINDOW) return false
  refreshesInWindow++
  return true
}

// Through x()/y(): a position may not have fields
function exactPositionOf(interpreter: Interpreter, position: RuntimeObject): Position {
  return {
    x: interpreter.send('x', position)!.innerNumber!,
    y: interpreter.send('y', position)!.innerNumber!,
  }
}

export function visualState(interpreter: Interpreter, visual: RuntimeObject, now: number = Date.now()): VisualState {
  sweepWallCache(now)
  const cachedWall = wallCache.get(visual.id)
  if (cachedWall) {
    cachedWall.lastSeen = now
    if (cachedWall.expiresAt > now || !takeWallRefresh(now)) return cachedWall.state
  }

  const image = invokeMethod(interpreter, visual, 'image')
  const text = invokeMethod(interpreter, visual, 'text')
  const textColor = invokeMethod(interpreter, visual, 'textColor')
  const textSize = invokeOptional(interpreter, visual, 'textSize')?.innerNumber
  const position = interpreter.send('position', visual)!
  const roundedPosition = interpreter.send('round', position)!
  const x = roundedPosition.get('x')!.innerNumber!
  const y = roundedPosition.get('y')!.innerNumber!
  const message = visual.get('message')?.innerString
  const messageTime = visual.get('messageTime')?.innerNumber
  const state: VisualState = { image, position: { x, y }, text, textColor, textSize, message, messageTime }

  // Optional first-person view: the new keys are only added when the visual defines the methods,
  // so 2D games get exactly the same VisualState as before.
  const isWall = invokeOptional(interpreter, visual, 'isWall')
  if (isWall) {
    state.isWall = isWall.innerBoolean
    if (state.isWall) {
      wallCache.set(visual.id, { state, expiresAt: now + WALL_CACHE_TTL_MS, lastSeen: now })
      return state
    }
  }

  const cameraAngle = invokeOptional(interpreter, visual, 'cameraAngle')
  if (cameraAngle) {
    state.cameraAngle = cameraAngle.innerNumber
    // The camera moves continuously: its exact position
    state.exactPosition = exactPositionOf(interpreter, position)
    const ceilingColor = invokeMethod(interpreter, visual, 'ceilingColor')
    const floorColor = invokeMethod(interpreter, visual, 'floorColor')
    const hudHeight = invokeOptional(interpreter, visual, 'hudHeight')
    if (ceilingColor !== undefined) state.ceilingColor = ceilingColor
    if (floorColor !== undefined) state.floorColor = floorColor
    if (hudHeight) state.hudHeight = hudHeight.innerNumber
    return state
  }

  // Sprites that move continuously (enemies, projectiles) are drawn at their exact position
  const isSprite = invokeOptional(interpreter, visual, 'isSprite')
  if (isSprite) {
    state.isSprite = isSprite.innerBoolean
    if (state.isSprite) state.exactPosition = exactPositionOf(interpreter, position)
    return state
  }

  // HUD: drawn over the first-person view, as in 2D
  const isHud = invokeOptional(interpreter, visual, 'isHud')
  if (isHud) state.isHud = isHud.innerBoolean

  return state
}

export function flushEvents(interpreter: Interpreter, ms: number): void {
  interpreter.send(
    'flushEvents',
    interpreter.object('wollok.game.game'),
    interpreter.reify(ms),
  )
}

export function canvasResolution(interpreter: Interpreter): Resolution {
  const game = interpreter.object(GAME_MODULE)
  const cellPixelSize = game.get('cellSize')!.innerNumber!
  const width = round(game.get('width')!.innerNumber!) * cellPixelSize
  const height = round(game.get('height')!.innerNumber!) * cellPixelSize
  return { width, height }
}

export function queueEvent(interpreter: Interpreter, ...events: RuntimeObject[][]): void {
  const io = interpreter.object('wollok.lang.io')
  events.forEach(e => interpreter.send('queueEvent', io, ...e))
}

export interface BoardState {
  cellSize: number
  boardGround?: string
  ground: string
  width: number
  height: number
}

export function boardState(game: RuntimeObject): BoardState {
  const cellSize = game.get('cellSize')!.innerNumber!
  const boardGround = game.get('boardGround')?.innerString
  const ground = game.get('ground')!.innerString!
  const width = game.get('width')!.innerNumber!
  const height = game.get('height')!.innerNumber!
  return { cellSize, boardGround, ground, width, height }
}

export type SoundStatus = 'played' | 'paused' | 'stopped'
export interface SoundState {
  id: Id;
  file: string;
  status: SoundStatus;
  volume: number;
  loop: boolean;
}

export function soundState(soundInstance: RuntimeObject): SoundState {
  return {
    id: soundInstance.id,
    file: soundInstance.get('file')!.innerString!,
    status: soundInstance.get('status')!.innerString! as SoundStatus,
    volume: soundInstance.get('volume')!.innerNumber!,
    loop: soundInstance.get('loop')!.innerBoolean!,
  }
}