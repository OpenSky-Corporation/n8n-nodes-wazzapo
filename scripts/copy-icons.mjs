// Копирует значки (png, svg) рядом с собранными узлами: n8n ищет file:wazzapo.png в папке узла.
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function walk(dir) {
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walk(path);
		else if (/\.(png|svg)$/.test(name)) {
			const target = join(root, 'dist', relative(root, path));
			mkdirSync(dirname(target), { recursive: true });
			copyFileSync(path, target);
		}
	}
}

for (const dir of ['credentials', 'nodes']) walk(join(root, dir));
