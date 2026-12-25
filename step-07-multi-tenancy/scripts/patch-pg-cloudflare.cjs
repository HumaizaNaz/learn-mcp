// Temporary, version-locked workaround for node-postgres issue #3805.
// Only the pending read cancelled by an intentional end() is handled.
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(require.resolve('pg-cloudflare/package.json'));
const metadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (metadata.version !== '1.4.1') throw new Error('Review socket patch before changing pg-cloudflare version');
const file = path.join(root, 'dist', 'index.js');
let source = fs.readFileSync(file, 'utf8');
const marker = '/* stockroom: pg-cloudflare shutdown patch */';
if (!source.includes(marker)) {
  const replacements = [
    ['        this.destroyed = false;', `        this.destroyed = false;\n        this._ending = false; ${marker}`],
    ['            const { done, value } = await this._cfReader.read();', `            let result;\n            try {\n                result = await this._cfReader.read();\n            } catch (error) {\n                if (this._ending) return;\n                throw error;\n            }\n            const { done, value } = result;`],
    ["        log('ending CF socket');", "        this._ending = true;\n        log('ending CF socket');"],
  ];
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw new Error('Unexpected pg-cloudflare source; refusing to patch');
    source = source.replace(before, after);
  }
  fs.writeFileSync(file, source);
}
console.log('pg-cloudflare shutdown patch present (1.4.1).');
