/**
 * 内置 4 道零配置全学科公开示范题加载与灌库（2 道物理 + 2 道数学动态图示范）
 */
import { db } from '../../core/db.js';
import { normalizeProblem } from '../../core/schema.js';

const DEMO_FILES = [
  'src/data/demos/demo-calc-arc-board.json?v=4',
  'src/data/demos/demo-choice-magnetic-circle.json?v=3',
  'src/data/demos/demo-math-conic-locus.json?v=5',
  'src/data/demos/demo-math-solid-3d.json?v=4',
];

let cachedDemos = null;

export async function loadDemoProblems() {
  if (cachedDemos) return cachedDemos;
  const loaded = [];
  for (const url of DEMO_FILES) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`示范题加载失败：${url}`);
    const json = await res.json();
    const norm = normalizeProblem(json);
    if (norm.ok) loaded.push(norm.data);
  }
  cachedDemos = loaded;
  return loaded;
}

export async function seedDemosToDB() {
  const demos = await loadDemoProblems();
  for (const demo of demos) {
    const existing = await db.get('problems', demo.meta.id);
    if (!existing || (existing.demoVersion || 0) < (demo.meta.demoVersion || 1)) {
      await db.saveProblem(demo, { isDemo: true });
    }
  }
  return demos;
}
