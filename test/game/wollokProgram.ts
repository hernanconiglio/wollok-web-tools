import { Environment, Interpreter, WRENatives, buildEnvironment, interpret } from 'wollok-ts'
import { getProgramIn } from '../../src/game/gameProject.js'

// Building an environment (linking the whole stdlib) is the slow part: build it once per source,
// and run every test on a fresh interpreter.
const environments = new Map<string, Environment>()

export const SLOW_TEST_TIMEOUT = 10_000

/** Runs the program `name` defined in `content` (the file is named `name`.wlk) */
export function runProgram(name: string, content: string): Interpreter {
  const key = `${name}\n${content}`
  if (!environments.has(key)) environments.set(key, buildEnvironment([{ name: `${name}.wlk`, content }]))
  const environment = environments.get(key)!
  const interpreter = interpret(environment, WRENatives)
  interpreter.exec(getProgramIn(name, environment))
  return interpreter
}