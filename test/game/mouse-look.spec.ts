import { should } from 'chai'
import { readFileSync } from 'fs'
import { Interpreter, WRENatives, buildEnvironment, interpret } from 'wollok-ts'
import { getProgramIn } from '../../src/game/gameProject.js'
import { MOUSE_LOOK_LIMIT, createMouseLookAccumulator } from '../../src/game/mouseLook.js'
import { buildMouseClickedEvent, buildMouseLookEvent, flushEvents, queueEvent, visualState } from '../../src/game/utils.js'

should()

function run(name: string, content: string): Interpreter {
  const environment = buildEnvironment([{ name: `${name}.wlk`, content }])
  const interpreter = interpret(environment, WRENatives)
  interpreter.exec(getProgramIn(name, environment))
  return interpreter
}

describe('mouse look', () => {

  describe('accumulator', () => {
    it('adds the deltas between takes', () => {
      const accumulator = createMouseLookAccumulator()
      accumulator.add(10)
      accumulator.add(-3)
      accumulator.add(25)
      accumulator.take().should.equal(32)
    })

    it(`clips every take to ±${MOUSE_LOOK_LIMIT}`, () => {
      const accumulator = createMouseLookAccumulator()
      accumulator.add(150)
      accumulator.add(150)
      accumulator.take().should.equal(MOUSE_LOOK_LIMIT)
      accumulator.add(-5000)
      accumulator.take().should.equal(-MOUSE_LOOK_LIMIT)
    })

    it('resets after take', () => {
      const accumulator = createMouseLookAccumulator()
      accumulator.add(42)
      accumulator.take()
      accumulator.take().should.equal(0)
    })

    it('takes 0 when there was no movement', () => {
      createMouseLookAccumulator().take().should.equal(0)
    })
  })

  it('builds a mouse look event with the horizontal movement', () => {
    const interpreter = run('vacio', 'program vacio {}')
    const [name, dx] = buildMouseLookEvent(interpreter, 50)
    name.innerString!.should.equal('mouselook')
    dx.innerNumber!.should.equal(50)
  })

  describe('3D demo (example/raycaster.txt)', () => {
    const source = readFileSync(new URL('../../example/raycaster.txt', import.meta.url), 'utf8')
    let interpreter: Interpreter

    const jugador = () => interpreter.object('raycaster.jugador')
    const cameraAngle = () => visualState(interpreter, jugador()).cameraAngle!

    beforeEach(() => {
      interpreter = run('raycaster', source)
      // The camera only turns inside its onTick, which needs some elapsed time
      flushEvents(interpreter, 100)
    })

    it('a mouselook event turns the camera clockwise 0.12° per pixel (mouse to the right = turn right)', () => {
      const before = cameraAngle()
      queueEvent(interpreter, buildMouseLookEvent(interpreter, 50))
      flushEvents(interpreter, 200)
      cameraAngle().should.be.closeTo(before - 50 * 0.12, 1e-9)
    })

    it('a mouse click shoots', () => {
      visualState(interpreter, jugador()).image!.should.equal('arma.png')
      queueEvent(interpreter, buildMouseClickedEvent(interpreter, { x: 3, y: 4 }))
      flushEvents(interpreter, 200)
      visualState(interpreter, jugador()).image!.should.equal('armaFuego.png')
    })
  })

  it('2D games ignore mouselook events', () => {
    const interpreter = run('juego', `
      import wollok.game.*
      object pepita {
        var property position = game.at(2, 3)
        method image() = "pepita.png"
      }
      program juego {
        game.addVisual(pepita)
        game.start()
      }
    `)
    const pepita = interpreter.object('juego.pepita')
    const before = visualState(interpreter, pepita)
    queueEvent(interpreter, buildMouseLookEvent(interpreter, 50))
    flushEvents(interpreter, 100)
    visualState(interpreter, pepita).should.deep.equal(before)
  })
})