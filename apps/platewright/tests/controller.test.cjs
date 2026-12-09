'use strict';
// The page controller the Host serves (gui/src/app.js) is generated from the hand-written source and
// the names of the recipe pictures; it must match them, every recipe of the reference household has a
// picture file, and the pictures are served from the App's declared static root.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {build, pictures, aliases, TARGET} = require('../scripts/build-controller.cjs');
const root = path.resolve(__dirname, '..');

// Width and height from a baseline or progressive JPEG's start-of-frame segment.
function jpegSize(b) {
  assert.ok(b[0] === 0xff && b[1] === 0xd8, 'a JPEG file');
  for (let i = 2; i < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return {height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7)};
    i += 2 + len;
  }
  throw new Error('no frame header');
}

test('gui/src/app.js is generated from gui/src/controller.js and gui/public/pictures (npm run controller:check)', () => {
  assert.equal(fs.readFileSync(path.join(root, TARGET), 'utf8'), build(), TARGET + ' is out of date: run node scripts/build-controller.cjs');
});

test('the pictures are files under the declared static root, served as /pictures/<id>.jpg', () => {
  const gui = require('../contribution/gui.json');
  const web = gui.extensions.find(e => e.namespace === 'pale.web').data;
  assert.equal(web.root, 'gui/public');
  assert.equal(web.public, undefined, 'one published directory');
  // The published directory holds the pictures and nothing else: no page source, document or script.
  const walk = d => fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(path.join(root, web.root), path.join(d, e.name))]);
  const published = walk(path.join(root, web.root));
  assert.deepEqual(published.filter(f => !/^pictures\/[a-z0-9-]+\.jpg$/.test(f)), [], 'only pictures are published');
  const controller = fs.readFileSync(path.join(root, TARGET), 'utf8');
  assert.ok(controller.includes("'/pictures/'+key+'.jpg'"), 'the controller names pictures by their path under the root');
  assert.ok(!/base64|atob\(|createObjectURL/.test(controller), 'no picture travels inside the controller');
  for (const p of pictures()) assert.ok(fs.statSync(path.join(root, web.root, 'pictures', p.id + '.jpg')).isFile(), p.id);
});

test('every recipe of the reference household has a picture, and the pictures stay small', () => {
  const pics = pictures(), ids = new Set(pics.map(p => p.id)), alias = aliases(ids);
  const seed = require('../fixtures/reference.json');
  const missing = seed.recipes.filter(r => !ids.has(r.id) && !alias[r.id]).map(r => r.id);
  assert.deepEqual(missing, [], 'recipes without a picture');
  const unused = pics.filter(p => !seed.recipes.some(r => r.id === p.id)).map(p => p.id);
  assert.deepEqual(unused, [], 'pictures for no recipe');
  let total = 0;
  for (const p of pics) {
    const {width, height} = jpegSize(p.bytes);
    assert.ok(Math.max(width, height) <= 400 && Math.min(width, height) >= 300, `${p.id}: ${width}x${height}`);
    assert.ok(p.bytes.length <= 25000, `${p.id}: ${p.bytes.length} bytes`);
    total += p.bytes.length;
  }
  assert.ok(total <= 1200000, 'pictures together ' + total + ' bytes');
});
