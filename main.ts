// Driver for the diff-speed entry: reads every case from the input directory,
// answers each one with run() from solve.js, and writes the answers in order.
//
// Runs on Node 22, which executes this TypeScript file as-is. The input and
// output directories are /input and /output in the grading container, and can
// be pointed elsewhere locally with MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// Turn V8's incremental marking off before solve.js loads, so the whole run
// (including its garbage collection) behaves the way the house baseline does.
setFlagsFromString('--no-incremental-marking');

const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8')) as {
  id: string;
  input: unknown;
}[];

const answers: unknown[] = [];
for (const c of cases) {
  // Each case is answered on its own, in the order the file lists them.
  answers.push(run(c.input));
}
writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
