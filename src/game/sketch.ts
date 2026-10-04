import p5 from 'p5'
import { Id } from 'wollok-ts'
import Game from './game.js'
import { MediaFile } from './gameProject.js'
import { GameSound } from './gameSound.js'
import { createMouseLookAccumulator } from './mouseLook.js'
import { resizeCanvas } from './render.js'
import { hasPointerLock, isView3DActive } from './render3d.js'
import { MouseButtonName, Position, pixelsToPosition, wKeyCode } from './utils.js'
import { Howl } from 'howler'
import BASE64_IMAGES from './images'

export const sketch = (game: Game, projectImages: MediaFile[], projectSounds: MediaFile[], canvasParent?: HTMLElement) => (p: p5): void => {
  const images = new Map<string, p5.Image>()
  const sounds = new Map<Id, Howl>()
  const currentSounds = new Map<Id, GameSound>()
  const baseRemove = p.remove

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  let stop = false
  const gamePaused = false
  const audioMuted = false
  let lastMousePosition: Position | undefined

  // Mouse look (first-person view only): clicking the canvas captures the mouse (Pointer Lock)
  // and its horizontal movement is sent to Wollok once per frame as a 'mouselook' event.
  const mouseLook = createMouseLookAccumulator()
  let canvas: HTMLCanvasElement | undefined

  const onCanvasClick = () => {
    if (canvas && isView3DActive(p) && !hasPointerLock(p))
      // Chrome rejects it when it comes too soon after ESC: the next click tries again
      Promise.resolve(canvas.requestPointerLock()).catch(() => {})
  }

  const onMouseMove = (event: MouseEvent) => {
    if (hasPointerLock(p)) mouseLook.add(event.movementX)
  }

  p.preload = () => {
    BASE64_IMAGES.forEach((base64Data, path) =>
      images.set(path, p.loadImage(base64Data))
    )
    const fallbackImage = images.get('wko.png')!
    projectImages.forEach(({ possiblePaths, url }) =>
      possiblePaths.forEach(path => {
        // We can also load images as base64 strings,
        // dont append a cache buster to those
        const isDataUrl = url.startsWith('data:')
        images.set(path, p.loadImage(url + (isDataUrl ? '' : `?cb=${Date.now()}`), () => {}, () => {
          images.set(path, fallbackImage)
        }))
      })
    )
    projectSounds.forEach(({ possiblePaths, url }) =>
      possiblePaths.forEach(path =>
        sounds.set(path, new Howl({ src: url }))
      )
    )
  }

  p.setup = () => {
    const { width, height } = game.canvasResolution
    const renderer = p.createCanvas(width, height)
    // right click is a game event: don't open the browser context menu over the board
    renderer.elt.addEventListener('contextmenu', (event: Event) => event.preventDefault())
    if (canvasParent) renderer.parent(canvasParent)
    resizeCanvas(width, height, renderer, canvasParent)

    canvas = renderer.elt as HTMLCanvasElement
    canvas.addEventListener('click', onCanvasClick)
    document.addEventListener('mousemove', onMouseMove)
  }

  p.draw = () => {
    if (gamePaused) return
    if (!game.running) { stop = true }
    else {
      const dx = mouseLook.take()
      if (dx !== 0) game.queueMouseLookEvent(dx)
      // With the pointer captured (3D view) mouseX/mouseY are frozen: no cell moves
      if (!hasPointerLock(p)) queueMouseMove()
      game.step(p, { images, sounds, currentSounds, audioMuted, gamePaused })
      // The pointer is only captured in 3D: give it back if the game went back to 2D
      if (hasPointerLock(p) && !isView3DActive(p)) document.exitPointerLock()
    }
  }

  const mouseOverCanvas = (): boolean =>
    p.mouseX >= 0 && p.mouseX < p.width && p.mouseY >= 0 && p.mouseY < p.height

  const mousePosition = (): Position => pixelsToPosition(p.mouseX, p.mouseY, game.board, p.height)

  const mouseButton = (): MouseButtonName | undefined => {
    if (p.mouseButton === p.LEFT) return 'left'
    if (p.mouseButton === p.RIGHT) return 'right'
    return undefined
  }

  // Once per frame, and only when the pointer moves to another cell,
  // so the event queue is not flooded with every native mousemove
  const queueMouseMove = () => {
    if (!mouseOverCanvas()) return
    const position = mousePosition()
    if (lastMousePosition?.x === position.x && lastMousePosition?.y === position.y) return
    lastMousePosition = position
    game.queueMouseEvent('mousemove', position)
  }


  p.keyPressed = () => {
    if (!gamePaused) {
      window.performance.mark('key-start')
      game.queueKeyPressEvent(wKeyCode(p.key, p.keyCode), 'ANY')
      window.performance.mark('key-end')
      window.performance.measure('key-start-to-end', 'key-start', 'key-end')
    }

    return false
  }

  p.keyReleased = () => {
    const keyCode = wKeyCode(p.key, p.keyCode)
    game.queueKeyReleaseEvent(keyCode, 'ANY')
    return false
  }

  // Mouse handlers return undefined (not false) outside the board,
  // so the rest of the page keeps its default mouse behaviour

  p.mousePressed = () => {
    const button = mouseButton()
    if (gamePaused || !button || !mouseOverCanvas()) return
    game.queueMouseEvent(`${button}press`, mousePosition())
    return false
  }

  // Released even outside the board, so whilePressedDo never gets stuck
  p.mouseReleased = () => {
    const button = mouseButton()
    if (gamePaused || !button) return
    const position = mousePosition()
    game.queueMouseEvent(`${button}release`, position)
    if (button === 'right' && mouseOverCanvas()) game.queueMouseEvent('rightclick', position)
    return mouseOverCanvas() ? false : undefined
  }

  p.mouseClicked = () => {
    if (gamePaused || !mouseOverCanvas()) return
    game.queueMouseEvent('mouseclick', mousePosition())
    return false
  }

  p.doubleClicked = () => {
    if (gamePaused || !mouseOverCanvas()) return
    game.queueMouseEvent('doubleclick', mousePosition())
    return false
  }

  p.remove = () => {
    canvas?.removeEventListener('click', onCanvasClick)
    document.removeEventListener('mousemove', onMouseMove)
    if (canvas && hasPointerLock(p)) document.exitPointerLock()
    baseRemove.call(p)
    sounds.forEach( sound => sound.unload())
  }
}