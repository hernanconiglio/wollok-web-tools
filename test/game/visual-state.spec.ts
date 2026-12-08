import { should } from 'chai'
import { readFileSync } from 'fs'
import { Interpreter, RuntimeObject } from 'wollok-ts'
import { findCamera } from '../../src/game/raycaster.js'
import { VisualState, WALL_CACHE_TTL_MS, WALL_REFRESHES_PER_WINDOW, WALL_REFRESH_WINDOW_MS, clearWallCache, visualState } from '../../src/game/utils.js'
import { SLOW_TEST_TIMEOUT, runProgram } from './wollokProgram.js'

should()

// Copy of visualState as it was before the optional 3D view, to check that 2D games are not affected
function legacyVisualState(interpreter: Interpreter, visual: RuntimeObject): VisualState {
  const invokeMethod = (method: string) => {
    const lookedUpMethod = visual.module.lookupMethod(method, 0)
    return lookedUpMethod && interpreter.invoke(lookedUpMethod, visual)!
  }
  const image = invokeMethod('image')?.innerString
  const text = invokeMethod('text')?.innerString
  const textColor = invokeMethod('textColor')?.innerString
  const textSize = invokeMethod('textSize')?.innerNumber
  const position = interpreter.send('position', visual)!
  const roundedPosition = interpreter.send('round', position)!
  const x = roundedPosition.get('x')!.innerNumber!
  const y = roundedPosition.get('y')!.innerNumber!
  const message = visual.get('message')?.innerString
  const messageTime = visual.get('messageTime')?.innerNumber
  return { image, position: { x, y }, text, textColor, textSize, message, messageTime }
}

function visualsOf(interpreter: Interpreter): RuntimeObject[] {
  return interpreter.object('wollok.game.game').get('visuals')?.innerCollection ?? []
}


describe('visualState', function () {
  this.timeout(SLOW_TEST_TIMEOUT)

  beforeEach(clearWallCache)

  describe('2D games', () => {
    const GAME_2D = `
      import wollok.game.*
      object pepita {
        var property position = game.at(2.4, 3.6)
        method image() = "pepita.png"
      }
      object cartel {
        method position() = game.at(1, 1)
        method text() = "hola"
        method textColor() = "FF0000"
      }
      class Roca {
        const property position
        method image() = "roca.png"
      }
      object invisible {
        method position() = game.origin()
      }
      program juego {
        game.addVisual(pepita)
        game.addVisual(cartel)
        game.addVisual(new Roca(position = game.at(4, 0)))
        game.addVisual(invisible)
        game.say(pepita, "hola!")
      }
    `

    it('produce exactly the same VisualState as before', () => {
      const interpreter = runProgram('juego', GAME_2D)
      const visuals = visualsOf(interpreter)
      visuals.should.have.length(4)
      visuals.forEach(visual =>
        visualState(interpreter, visual).should.deep.equal(legacyVisualState(interpreter, visual))
      )
    })

    it('are never cached', () => {
      const interpreter = runProgram('juego', GAME_2D)
      const [pepita] = visualsOf(interpreter)
      const first = visualState(interpreter, pepita, 1000)
      interpreter.send('position', pepita, interpreter.send('at', interpreter.object('wollok.game.game'), interpreter.reify(5), interpreter.reify(5))!)
      visualState(interpreter, pepita, 1001).position.should.deep.equal({ x: 5, y: 5 })
      first.position.should.deep.equal({ x: 2, y: 4 })
    })

    it('have no camera', () => {
      const interpreter = runProgram('juego', GAME_2D)
      const states = visualsOf(interpreter).map(visual => visualState(interpreter, visual))
      ;(findCamera(states) === undefined).should.equal(true)
    })
  })

  describe('3D demo (example/raycaster.txt)', () => {
    const source = readFileSync(new URL('../../example/raycaster.txt', import.meta.url), 'utf8')
    let interpreter: Interpreter
    let states: VisualState[]

    beforeEach(() => {
      interpreter = runProgram('raycaster', source)
      states = visualsOf(interpreter).map(visual => visualState(interpreter, visual))
    })

    it('has 104 walls, 4 soldiers and a camera', () => {
      states.should.have.length(109)
      states.filter(state => state.isWall === true).should.have.length(104)
      states.filter(state => state.image?.startsWith('soldado')).should.have.length(4)
      findCamera(states)!.image!.should.equal('arma.png')
    })

    it('walls carry their texture and rounded cell', () => {
      const corner = states.find(state => state.isWall && state.position.x === 0 && state.position.y === 11)!
      corner.image!.should.equal('paredAzul.png')
      states.filter(state => state.image === 'paredPiedra.png').every(state => state.isWall).should.equal(true)
    })

    it('soldiers do not get any 3D key', () => {
      const soldier = states.find(state => state.image === 'soldado.png')!
      Object.keys(soldier).should.have.members(['image', 'position', 'text', 'textColor', 'textSize', 'message', 'messageTime'])
    })

    it('the camera carries its angle, exact position, HUD and colors', () => {
      const camera = findCamera(states)!
      camera.cameraAngle!.should.equal(90)
      camera.exactPosition!.should.deep.equal({ x: 1, y: 10 })
      camera.position.should.deep.equal({ x: 1, y: 10 })
      camera.text!.should.equal('Vida: 100    Enemigos: 4')
      camera.textColor!.should.equal('FFE066')
      camera.ceilingColor!.should.equal('2c2c34')
      camera.floorColor!.should.equal('5a5650')
    })

    it('the camera position is not rounded, but position still is', () => {
      const jugador = interpreter.object('raycaster.jugador')
      interpreter.send('colocarEn', jugador, interpreter.reify(1.3), interpreter.reify(9.7))
      interpreter.send('girar', jugador, interpreter.reify(45))
      const camera = visualState(interpreter, jugador)
      camera.exactPosition!.should.deep.equal({ x: 1.3, y: 9.7 })
      camera.position.should.deep.equal({ x: 1, y: 10 })
      camera.cameraAngle!.should.equal(135)
    })

    describe('wall cache', () => {
      beforeEach(clearWallCache)

      const wallOf = () => visualsOf(interpreter).find(visual => visual.module.lookupMethod('isWall', 0))!

      it(`reuses a wall state for ${WALL_CACHE_TTL_MS} ms`, () => {
        const wall = wallOf()
        const first = visualState(interpreter, wall, 10_000)
        visualState(interpreter, wall, 10_000 + WALL_CACHE_TTL_MS - 1).should.equal(first)
      })

      it('asks the interpreter again when the TTL expires', () => {
        const wall = wallOf()
        const first = visualState(interpreter, wall, 10_000)
        const refreshed = visualState(interpreter, wall, 10_000 + WALL_CACHE_TTL_MS)
        refreshed.should.not.equal(first)
        refreshed.should.deep.equal(first)
      })

      it('does not cache non-walls', () => {
        const jugador = interpreter.object('raycaster.jugador')
        visualState(interpreter, jugador, 10_000).should.not.equal(visualState(interpreter, jugador, 10_000))
      })

      it(`refreshes at most ${WALL_REFRESHES_PER_WINDOW} expired walls every ${WALL_REFRESH_WINDOW_MS} ms, the rest keep their state`, () => {
        const walls = visualsOf(interpreter).filter(visual => visual.module.lookupMethod('isWall', 0))
        const first = walls.map(wall => visualState(interpreter, wall, 10_000))
        const expired = 10_000 + WALL_CACHE_TTL_MS
        const second = walls.map(wall => visualState(interpreter, wall, expired))
        const refreshed = second.filter((state, i) => state !== first[i])
        refreshed.should.have.length(WALL_REFRESHES_PER_WINDOW)
        const nextWindow = walls.map(wall => visualState(interpreter, wall, expired + WALL_REFRESH_WINDOW_MS))
        nextWindow.filter((state, i) => state !== second[i]).should.have.length(WALL_REFRESHES_PER_WINDOW)
      })
    })
  })

  describe('sprites, HUD and camera HUD height', () => {
    const GAME = `
      import wollok.game.*
      object camara {
        method position() = game.at(1.5, 2.25)
        method cameraAngle() = 0
        method hudHeight() = 6
      }
      object demonio {
        method position() = game.at(3.4, 4.6)
        method image() = "demonio.png"
        method isSprite() = true
      }
      object barra {
        method position() = game.origin()
        method image() = "barra.png"
        method isHud() = true
      }
      object lampara {
        method position() = game.at(2.4, 2)
        method image() = "lampara.png"
      }
      program juego {
        [camara, demonio, barra, lampara].forEach { v => game.addVisual(v) }
      }
    `
    let states: VisualState[]

    beforeEach(() => {
      const interpreter = runProgram('juego', GAME)
      states = visualsOf(interpreter).map(visual => visualState(interpreter, visual))
    })

    it('the camera carries the height of the HUD (in cells)', () => {
      states[0].hudHeight!.should.equal(6)
    })

    it('a visual that defines isSprite() carries its exact position, and still its rounded one', () => {
      states[1].isSprite!.should.equal(true)
      states[1].exactPosition!.should.deep.equal({ x: 3.4, y: 4.6 })
      states[1].position.should.deep.equal({ x: 3, y: 5 })
    })

    it('a visual that defines isHud() is marked as HUD', () => {
      states[2].isHud!.should.equal(true)
      ;(states[2].exactPosition === undefined).should.equal(true)
    })

    it('other visuals do not get any new key', () => {
      Object.keys(states[3]).should.have.members(['image', 'position', 'text', 'textColor', 'textSize', 'message', 'messageTime'])
    })
  })
})