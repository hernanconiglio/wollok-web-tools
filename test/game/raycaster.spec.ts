import { should } from 'chai'
import { BOUNDARY_WALL, Camera, FOV_DEG, Sprite, WallColumn, WallMap, buildWallMap, castRays, findCamera, normalizeAngle, projectSprites, projectionScale, zBufferFrom } from '../../src/game/raycaster.js'
import { BoardState, VisualState } from '../../src/game/utils.js'

should()

const SCREEN_WIDTH = 600

// Rows are written top to bottom, as seen on the 2D board: the last row is y = 0.
// '#' = wall (image 'wall.png'), anything else = empty.
function mapFrom(rows: string[]): WallMap {
  const height = rows.length
  const width = rows[0].length
  const visuals: VisualState[] = []
  rows.forEach((row, r) =>
    [...row].forEach((cell, x) => {
      if (cell === '#') visuals.push({ position: { x, y: height - 1 - r }, image: 'wall.png', isWall: true })
    })
  )
  return buildWallMap(visuals, board(width, height))
}

function board(width: number, height: number): BoardState {
  return { cellSize: 50, ground: 'ground.png', width, height }
}

function camera(x: number, y: number, angleDeg: number): Camera {
  return { x, y, angleDeg, fovDeg: FOV_DEG }
}

function centerColumn(columns: WallColumn[]): WallColumn {
  return columns[columns.length / 2]
}

// 7x7 room: border walls plus nothing inside, camera in the middle (3, 3).
// Every inner face of the border is at distance 2.5 from the center.
const ROOM = mapFrom([
  '#######',
  '#.....#',
  '#.....#',
  '#.....#',
  '#.....#',
  '#.....#',
  '#######',
])

describe('raycaster', () => {

  describe('normalizeAngle', () => {
    it('maps any angle into [0, 360)', () => {
      normalizeAngle(0).should.equal(0)
      normalizeAngle(360).should.equal(0)
      normalizeAngle(450).should.equal(90)
      normalizeAngle(-90).should.equal(270)
      normalizeAngle(-720).should.equal(0)
    })
  })

  describe('castRays', () => {

    it('casts one column per pixel by default, and one per 2 pixels with columnWidth 2', () => {
      castRays(camera(3, 3, 0), ROOM, SCREEN_WIDTH).should.have.length(600)
      const columns = castRays(camera(3, 3, 0), ROOM, SCREEN_WIDTH, 2)
      columns.should.have.length(300)
      columns[1].screenX.should.equal(2)
      columns[1].width.should.equal(2)
    })

    const axes: [string, number, 'x' | 'y'][] = [
      ['east (0°)', 0, 'x'],
      ['north (90°)', 90, 'y'],
      ['west (180°)', 180, 'x'],
      ['south (270°)', 270, 'y'],
    ]

    axes.forEach(([name, angle, side]) => {
      it(`looking ${name} hits the facing wall at the expected perpendicular distance`, () => {
        const column = centerColumn(castRays(camera(3, 3, angle), ROOM, SCREEN_WIDTH))
        column.distance.should.be.closeTo(2.5, 1e-9)
        column.side.should.equal(side)
        column.wall.image!.should.equal('wall.png')
      })

      it(`looking ${name} produces finite distances in every column (no division by zero)`, () => {
        castRays(camera(3, 3, angle), ROOM, SCREEN_WIDTH).forEach(column => {
          Number.isFinite(column.distance).should.equal(true)
          Number.isFinite(column.texX).should.equal(true)
          column.distance.should.be.greaterThan(0)
        })
      })

      it(`looking ${name} keeps the texture unmirrored (texX grows left to right)`, () => {
        const columns = castRays(camera(3, 3, angle), ROOM, SCREEN_WIDTH)
        const left = columns[columns.length / 2 - 10]
        const right = columns[columns.length / 2 + 10]
        right.texX.should.be.greaterThan(left.texX)
      })
    })

    it('uses perpendicular distance: a flat wall is at the same distance in every column (no fish-eye)', () => {
      const corridor = mapFrom([
        '...#',
        '...#',
        '...#',
        '...#',
        '...#',
        '...#',
        '...#',
        '...#',
        '...#',
      ])
      // Camera at x = 0, wall face at x = 2.5. The wall spans the whole field of view.
      castRays(camera(0, 4, 0), corridor, SCREEN_WIDTH).forEach(column =>
        column.distance.should.be.closeTo(2.5, 1e-9)
      )
    })

    it('normalizes the camera angle (450° looks north, -90° looks south)', () => {
      centerColumn(castRays(camera(3, 3, 450), ROOM, SCREEN_WIDTH)).side.should.equal('y')
      centerColumn(castRays(camera(3, 3, -90), ROOM, SCREEN_WIDTH)).distance.should.be.closeTo(2.5, 1e-9)
    })

    it('sees walls on the left half of the screen to the left of the camera', () => {
      // Looking east from (1, 1): a wall only at north-east (3, 3) must appear on the left half.
      const map = mapFrom([
        '.....',
        '...#.',
        '.....',
        '.....',
        '.....',
      ])
      const columns = castRays(camera(1, 1, 0), map, SCREEN_WIDTH)
      const hits = columns.filter(c => c.wall !== BOUNDARY_WALL)
      hits.should.not.have.length(0)
      hits.forEach(c => c.screenX.should.be.lessThan(SCREEN_WIDTH / 2))
    })

    it('works with the camera right against a wall', () => {
      const column = centerColumn(castRays(camera(5.49, 3, 0), ROOM, SCREEN_WIDTH))
      column.distance.should.be.closeTo(0.01, 1e-9)
      column.distance.should.be.greaterThan(0)
    })

    it('treats the outside of the board as a solid wall when there are no walls', () => {
      const empty = buildWallMap([], board(5, 5))
      const columns = castRays(camera(2, 2, 0), empty, SCREEN_WIDTH)
      centerColumn(columns).distance.should.be.closeTo(2.5, 1e-9)
      columns.forEach(column => column.wall.should.equal(BOUNDARY_WALL))
    })
  })

  describe('buildWallMap', () => {
    it('places only visuals with isWall() == true, in their (rounded) cell', () => {
      const map = buildWallMap([
        { position: { x: 1, y: 2 }, image: 'brick.png', isWall: true },
        { position: { x: 2, y: 2 }, image: 'notAWall.png', isWall: false },
        { position: { x: 3, y: 2 }, image: 'soldier.png' },
      ], board(5, 5))
      map.wallAt(1, 2)!.image!.should.equal('brick.png')
      ;(map.wallAt(2, 2) === undefined).should.equal(true)
      ;(map.wallAt(3, 2) === undefined).should.equal(true)
    })

    it('returns the boundary wall outside the board', () => {
      const map = buildWallMap([], board(5, 5))
      map.wallAt(-1, 0)!.should.equal(BOUNDARY_WALL)
      map.wallAt(5, 0)!.should.equal(BOUNDARY_WALL)
      map.wallAt(0, 5)!.should.equal(BOUNDARY_WALL)
    })

    it('keeps walls without image, so they can be drawn as a solid color', () => {
      const map = buildWallMap([{ position: { x: 1, y: 1 }, isWall: true }], board(3, 3))
      const wall = map.wallAt(1, 1)!
      ;(wall.image === undefined).should.equal(true)
    })
  })

  describe('findCamera', () => {
    it('returns undefined when no visual defines cameraAngle()', () => {
      (findCamera([{ position: { x: 0, y: 0 }, image: 'a.png' }]) === undefined).should.equal(true)
    })

    it('returns the first visual that defines cameraAngle()', () => {
      const first = { position: { x: 1, y: 1 }, cameraAngle: 0 }
      const second = { position: { x: 2, y: 2 }, cameraAngle: 90 }
      findCamera([{ position: { x: 0, y: 0 } }, first, second])!.should.equal(first)
    })
  })

  describe('projectSprites', () => {
    const scale = projectionScale(SCREEN_WIDTH, FOV_DEG)

    function sprite(x: number, y: number): Sprite {
      return { x, y, image: 'soldier.png', aspect: 1 }
    }

    function project(cam: Camera, map: WallMap, sprites: Sprite[]) {
      const zBuffer = zBufferFrom(castRays(cam, map, SCREEN_WIDTH), SCREEN_WIDTH)
      return projectSprites(cam, sprites, zBuffer, SCREEN_WIDTH)
    }

    it('projects a visible sprite in front of the camera, centered and scaled by distance', () => {
      const [projected] = project(camera(1, 3, 0), ROOM, [sprite(3, 3)])
      projected.distance.should.be.closeTo(2, 1e-9)
      projected.height.should.be.closeTo(scale / 2, 1e-9)
      projected.width.should.be.closeTo(scale / 2, 1e-9)
      ;(projected.screenX + projected.width / 2).should.be.closeTo(SCREEN_WIDTH / 2, 1e-9)
      projected.runs.should.have.length(1)
    })

    it('discards a sprite behind the camera', () => {
      project(camera(3, 3, 0), ROOM, [sprite(1, 3)]).should.have.length(0)
    })

    it('discards a sprite fully hidden behind a wall', () => {
      const map = mapFrom([
        '.......',
        '.......',
        '.......',
        '..#....',
        '.......',
        '.......',
        '.......',
      ])
      project(camera(0, 3, 0), map, [sprite(4, 3)]).should.have.length(0)
    })

    it('clips a sprite partially hidden behind a wall', () => {
      // Looking east from (0, 0): the wall at (2, 1) hides only the left (north) edge of the sprite at (4, 1).
      const map = mapFrom([
        '.......',
        '.......',
        '.......',
        '.......',
        '.......',
        '..#....',
        '.......',
      ])
      const [projected] = project(camera(0, 0, 0), map, [sprite(4, 1)])
      projected.runs.should.have.length(1)
      const [run] = projected.runs
      run.x0.should.be.greaterThan(projected.screenX)
      run.x1.should.be.closeTo(Math.min(projected.screenX + projected.width, SCREEN_WIDTH), 1)
    })

    it('sorts sprites from far to near', () => {
      const projected = project(camera(1, 3, 0), ROOM, [sprite(2, 3), sprite(4, 3), sprite(3, 3)])
      projected.map(p => p.distance).should.deep.equal([3, 2, 1])
    })
  })
})