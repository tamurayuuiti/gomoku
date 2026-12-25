// arena/engines.ts
// 対局させる版のソースを取得し、実行可能なモジュールへビルドする。
//
// 責務:
//   - 作業ツリー・git の版・任意のディレクトリからのソース取得
//   - 内容ハッシュを鍵としたビルド結果の再利用
//
// 注意:
//   - ソースは開始時に .arena/ へ複製するため、対局中に作業ツリーを編集しても影響しない。
//   - ビルドには開発依存の Vite を使う。

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const ARENA_DIR = path.join(REPO_ROOT, '.arena');

/** 作業ツリーを表す指定子 */
export const WORK_SPEC = 'work';

/** エンジンが依存するソースの範囲（src からの相対パス） */
const SOURCE_DIRS = ['utils', 'types'];
const ENTRY = 'utils/ai/search.ts';

/** src からの相対パス → 内容 */
type SourceFiles = Map<string, string>;

export interface Engine {
  /** 表示名。指定子とコミットの短縮ハッシュ */
  label: string;
  /** ソース内容のハッシュ。同じ値なら同一のエンジン */
  hash: string;
  /** ビルド済みモジュールの URL */
  url: string;
}

const git = (...args: string[]): string =>
  execFileSync('git', args, {
    cwd: REPO_ROOT,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// ============================================================
// ソース取得
// ============================================================

const readFromDirectory = (srcDir: string): SourceFiles => {
  const files: SourceFiles = new Map();
  for (const dir of SOURCE_DIRS) {
    const root = path.join(srcDir, dir);
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { recursive: true, encoding: 'utf-8' })) {
      if (!entry.endsWith('.ts')) continue;
      const relative = path.posix.join(dir, entry.replaceAll('\\', '/'));
      files.set(relative, readFileSync(path.join(srcDir, relative), 'utf-8'));
    }
  }
  return files;
};

const readFromCommit = (commit: string): SourceFiles => {
  const files: SourceFiles = new Map();
  const listed = git(
    'ls-tree', '-r', '--name-only', commit, '--',
    ...SOURCE_DIRS.map((dir) => `src/${dir}`)
  );
  for (const file of listed.split('\n')) {
    if (!file.endsWith('.ts')) continue;
    files.set(file.slice('src/'.length), git('show', `${commit}:${file}`));
  }
  return files;
};

const resolveCommit = (ref: string): string | null => {
  try {
    return git(
      'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`
    ).trim();
  } catch {
    return null;
  }
};

const readSource = (spec: string): { label: string; files: SourceFiles } => {
  if (spec === WORK_SPEC) {
    const head = git('rev-parse', '--short', 'HEAD').trim();
    const dirty = git('status', '--porcelain', '--', 'src').trim() !== '';
    return {
      label: `${WORK_SPEC}@${head}${dirty ? '+未コミット' : ''}`,
      files: readFromDirectory(path.join(REPO_ROOT, 'src')),
    };
  }

  const commit = resolveCommit(spec);
  if (commit) {
    return {
      label: `${spec}@${commit.slice(0, 7)}`,
      files: readFromCommit(commit),
    };
  }

  const directory = path.resolve(spec);
  if (existsSync(path.join(directory, ENTRY))) {
    return { label: directory, files: readFromDirectory(directory) };
  }

  throw new Error(
    `エンジンを特定できません: ${spec}\n` +
      `${WORK_SPEC}、git の版（ブランチ・タグ・コミット）、` +
      `または ${ENTRY} を含むディレクトリを指定してください。`
  );
};

// ============================================================
// ビルド
// ============================================================

const hashSource = (files: SourceFiles): string => {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) {
    hash.update(`${name}\0${files.get(name)}\0`);
  }
  return hash.digest('hex').slice(0, 16);
};

export const prepareEngine = async (spec: string): Promise<Engine> => {
  const source = readSource(spec);
  if (!source.files.has(ENTRY)) {
    throw new Error(`${source.label} に src/${ENTRY} がありません。`);
  }

  // 改行コードの差だけで別のエンジンと扱わないよう統一する。
  const files: SourceFiles = new Map(
    [...source.files].map(([name, text]) => [name, text.replaceAll('\r\n', '\n')])
  );
  const hash = hashSource(files);
  const root = path.join(ARENA_DIR, 'engines', hash);
  const outDir = path.join(root, 'dist');
  const output = path.join(outDir, 'engine.mjs');

  if (!existsSync(output)) {
    const srcDir = path.join(root, 'src');
    for (const [name, text] of files) {
      const file = path.join(srcDir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text, 'utf-8');
    }
    await build({
      configFile: false,
      root,
      logLevel: 'warn',
      resolve: { alias: { '@': srcDir } },
      build: {
        ssr: path.join(srcDir, ENTRY),
        outDir,
        minify: false,
        rollupOptions: { output: { entryFileNames: 'engine.mjs' } },
      },
    });
  }

  return { label: source.label, hash, url: pathToFileURL(output).href };
};
