import { should } from 'chai'
import { buildEnvironment, interpret, Interpreter, WRENatives } from 'wollok-ts'
import { buildDoubleClickedEvent, buildKeyPressEvent, buildKeyReleaseEvent, buildMouseClickedEvent, buildMouseEvent, isMouseEvent, mouseImage, pixelsToPosition, positionToPixels, updateMousePosition, visualState } from '../../src/game/utils.js'

should()

describe('Game', () => {

  it('converts board-cell positions back into pixel coordinates', () => {
    const pixels = positionToPixels({ x: 2, y: 0 }, 100, 10)
    pixels.should.deep.equal({ x: 20, y: 100 })
  })

  it('converts cursor pixels into board-cell positions', () => {
    const board = { cellSize: 10, width: 10, height: 10 }
    pixelsToPosition(0, 1, board, 100).should.deep.equal({ x: 0, y: 9 })
    pixelsToPosition(10, 1, board, 100).should.deep.equal({ x: 1, y: 9 })
    pixelsToPosition(10, 11, board, 100).should.deep.equal({ x: 1, y: 8 })
    pixelsToPosition(0, 11, board, 100).should.deep.equal({ x: 0, y: 8 })
  })

  describe('events', () => {
    let interpreter: Interpreter

    beforeEach(() => {
      const environment = buildEnvironment([{ name: 'main.wlk', content: 'object a {}' }])
      interpreter = interpret(environment, WRENatives)
    })

    it('builds a mouse clicked event with a board-cell position', () => {
      const [name, position] = buildMouseClickedEvent(interpreter, { x: 2, y: 0 })
      name.innerString!.should.deep.equal('mouseclick')
      position.get('x')!.innerNumber!.should.deep.equal(2)
      position.get('y')!.innerNumber!.should.deep.equal(0)
    })

    it('builds a double clicked event with a board-cell position', () => {
      const [name, position] = buildDoubleClickedEvent(interpreter, { x: 1, y: 3 })
      name.innerString!.should.deep.equal('doubleclick')
      position.get('x')!.innerNumber!.should.deep.equal(1)
      position.get('y')!.innerNumber!.should.deep.equal(3)
    })

    it('builds any mouse event with a board-cell position', () => {
      const [name, position] = buildMouseEvent(interpreter, 'rightpress', { x: 4, y: 2 })
      name.innerString!.should.equal('rightpress')
      position.get('x')!.innerNumber!.should.equal(4)
      position.get('y')!.innerNumber!.should.equal(2)
    })

    it('recognizes only the mouse events understood by wollok.game', () => {
      isMouseEvent('mouseclick').should.equal(true)
      isMouseEvent('rightrelease').should.equal(true)
      isMouseEvent('mousemove').should.equal(true)
      isMouseEvent('keypress').should.equal(false)
      isMouseEvent(undefined).should.equal(false)
    })

    it('updates mouse.position', () => {
      updateMousePosition(interpreter, { x: 3, y: 1 })
      const position = interpreter.object('wollok.game.mouse').get('position')!
      position.get('x')!.innerNumber!.should.equal(3)
      position.get('y')!.innerNumber!.should.equal(1)
    })

    it('has no custom pointer image by default', () => {
      should().not.exist(mouseImage(interpreter))
    })

    it('reads the custom pointer image', () => {
      interpreter.send('image', interpreter.object('wollok.game.mouse'), interpreter.reify('crosshair.png'))
      mouseImage(interpreter)!.should.equal('crosshair.png')
    })

    it('builds a key press event with the pressed key', () => {
      const event = buildKeyPressEvent(interpreter, 'KeyA')
      const values = event.map(entry => entry.innerString)
      values.should.deep.equal(['keypress', 'KeyA'])
    })

    it('builds a key release event with the released key', () => {
      const event = buildKeyReleaseEvent(interpreter, 'KeyA')
      const values = event.map(entry => entry.innerString)
      values.should.deep.equal(['keyrelease', 'KeyA'])
    })
  })

  describe('visual state', () => {
    let interpreter: Interpreter

    beforeEach(() => {
      const environment = buildEnvironment([{
        name: 'main.wlk', content: `
          import wollok.game.*

          object nada {
            method position() = game.at(1, 2)
          }

          object texto {
            method position() = game.at(3, 4)
            method text() = 'pepita'
            method textColor() = 'FF0000'
            method textSize() = 67
          }
        `,
      }])
      interpreter = interpret(environment, WRENatives)
    })

    it('reads text, color and size from the visual', () => {
      visualState(interpreter, interpreter.object('main.texto')).should.deep.equal({
        image: undefined,
        position: { x: 3, y: 4 },
        text: 'pepita',
        textColor: 'FF0000',
        textSize: 67,
        message: undefined,
        messageTime: undefined,
      })
    })

    it('leaves text, color and size undefined when the visual does not define them', () => {
      visualState(interpreter, interpreter.object('main.nada')).should.deep.equal({
        image: undefined,
        position: { x: 1, y: 2 },
        text: undefined,
        textColor: undefined,
        textSize: undefined,
        message: undefined,
        messageTime: undefined,
      })
    })
  })
})