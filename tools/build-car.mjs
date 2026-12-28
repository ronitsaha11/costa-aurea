// Builds car models: Blender script -> raw GLB -> welded, quantised, meshopt-compressed GLB.
//   npm run build:cars            all cars
//   npm run build:cars -- solenne just one
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'C:/Program Files/Blender Foundation';
const installed = existsSync(base) ? readdirSync(base).sort().map((d) => `${base}/${d}/blender.exe`) : [];
const blender = process.env.BLENDER ?? installed.at(-1) ?? 'blender';
const cli = join(root, 'node_modules/@gltf-transform/cli/bin/cli.js');
const wanted = process.argv.slice(2);
const cars = readdirSync(join(root, 'tools/blender')).filter((f) => f.endsWith('.py') && f !== 'carkit.py').map((f) => f.slice(0, -3))
  .filter((c) => !wanted.length || wanted.includes(c));

const run = (cmd, args) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { cwd: root });
  let log = '';
  p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  p.on('close', (code) => (code || /Traceback|WARN strip/.test(log) ? reject(new Error(log.slice(-2500))) : resolve(log)));
});

mkdirSync(join(root, 'tools/blender/out'), { recursive: true });
mkdirSync(join(root, 'public/models/cars'), { recursive: true });
for (const car of cars) {
  const t = Date.now(), raw = join(root, `tools/blender/out/${car}.glb`), welded = raw.replace('.glb', '.weld.glb'), light = raw.replace('.glb', '.light.glb'), out = join(root, `public/models/cars/${car}.glb`);
  await run(blender, ['-b', '--factory-startup', '-P', `tools/blender/${car}.py`, '--', '--export', raw]);
  const t1 = Date.now();
  await run(process.execPath, [cli, 'weld', raw, welded]);
  await run(process.execPath, [cli, 'meshopt', welded, out, '--level', 'medium']);
  // Opponents: the same car with far fewer triangles.
  await run(process.execPath, [cli, 'simplify', welded, light, '--ratio', '0.15', '--error', '0.01']);
  await run(process.execPath, [cli, 'meshopt', light, out.replace('.glb', '.light.glb'), '--level', 'medium']);
  console.log(`${car}: ${(statSync(out).size / 1024).toFixed(0)} KB  (model ${((t1 - t) / 1000).toFixed(1)}s, compress ${((Date.now() - t1) / 1000).toFixed(1)}s)`);
}
