#!/usr/bin/env node
/**
 * 插件加载链全身体检（静态核验，只读不改）：
 * 1. 命名导入绑定存在性：import { foo } from './x.js' 中 foo 必须是 x.js 的导出（含 export * 再导出）
 * 2. 默认导入存在性：目标模块必须有 export default
 * 3. 动态 import 变量遮蔽：函数内 const X = await import(...) 的 X 不得与同文件顶层声明或静态导入同名
 * 4. 循环依赖检测（模块级 import 图）
 *
 * 用法：node scripts/check-module-graph.mjs [插件根目录]（缺省为脚本上级目录）
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.argv[2] || join(scriptDir, '..'));

const files = [];
function collect(dir) {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        const st = statSync(p);
        if (st.isDirectory()) {
            if (name !== 'node_modules' && name !== '.git') collect(p);
        } else if (name.endsWith('.js')) files.push(p);
    }
}
collect(ROOT);

/** 按顶层逗号切分声明列表，忽略字符串与括号内部逗号 */
function splitTopLevelCommas(text) {
    const parts = [];
    let buf = '';
    let depth = 0;
    let quote = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
            buf += ch;
            if (ch === '\\') { buf += text[++i] || ''; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; buf += ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') { depth++; buf += ch; continue; }
        if (ch === ')' || ch === ']' || ch === '}') { depth--; buf += ch; continue; }
        if (ch === ',' && depth === 0) { parts.push(buf); buf = ''; continue; }
        buf += ch;
    }
    if (buf.trim()) parts.push(buf);
    return parts;
}

/** 从一段 const/let/var 声明体中提取绑定名（支持 a = 1, b = 2） */
function bindingNamesOf(declBody) {
    const names = [];
    for (const part of splitTopLevelCommas(declBody)) {
        const t = part.trim();
        if (!t) continue;
        const m = t.match(/^([A-Za-z_$][\w$]*)/);
        if (m) {
            names.push(m[1]);
            continue;
        }
        // 简单解构兜底：const { a, b: c } = ... / const [a, b] = ...
        if (t.startsWith('{') || t.startsWith('[')) {
            const end = t.search(/[}\]]/);
            if (end > 0) {
                for (const piece of t.slice(1, end).split(',')) {
                    const mm = piece.trim().match(/([A-Za-z_$][\w$]*)\s*$/);
                    if (mm) names.push(mm[1]);
                }
            }
        }
    }
    return names;
}

/** 找到从 start 起的一条语句结尾（顶层分号；无分号时退回行尾） */
function statementBody(src, start) {
    let depth = 0;
    let quote = '';
    for (let i = start; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') { quote = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
        if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
        if (ch === ';' && depth === 0) return src.slice(start, i);
    }
    const nl = src.indexOf('\n', start);
    return src.slice(start, nl < 0 ? src.length : nl);
}

// --- 解析每个文件的 import / export ---
// mods: 绝对路径 -> { imports:[{imported,local,from,default,ns,sideEffect}], dynamicImports:[{var,from,line}], exportNames:Set, defaultExport, starFrom:[] }
const mods = new Map();
for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const info = { imports: [], dynamicImports: [], dynamicCallCount: 0, exportNames: new Set(), defaultExport: false, starFrom: [] };
    const rel = relative(ROOT, f).replace(/\\/g, '/');

    // 静态 import（default / namespace / named / default+named）
    const reStatic = /import\s+(?:([A-Za-z_$][\w$]*)\s*,\s*)?(?:\{([^}]*)\}|(?:\*\s*as\s+([A-Za-z_$][\w$]*))|([A-Za-z_$][\w$]*))?\s*from\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = reStatic.exec(src))) {
        const spec = m[5];
        if (!spec.startsWith('.')) continue;
        if (m[1]) info.imports.push({ default: true, local: m[1], from: spec });
        if (m[2]) {
            for (const part of m[2].split(',')) {
                const t = part.trim(); if (!t) continue;
                const mm = t.match(/^([\w$]+)\s+as\s+([\w$]+)$/) || t.match(/^([\w$]+)$/);
                if (mm) info.imports.push({ imported: mm[1], local: mm[2] || mm[1], from: spec });
            }
        }
        if (m[3]) info.imports.push({ ns: true, local: m[3], from: spec });
        if (m[4]) info.imports.push({ default: true, local: m[4], from: spec });
    }
    // 纯副作用 import './x.js'
    const reSide = /^\s*import\s*['"]([^'"]+)['"]/gm;
    while ((m = reSide.exec(src))) {
        if (m[1].startsWith('.')) info.imports.push({ sideEffect: true, from: m[1] });
    }

    // export 声明：function / class
    const reFn = /export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g;
    while ((m = reFn.exec(src))) info.exportNames.add(m[1]);
    if (/export\s+default\b/.test(src)) info.defaultExport = true;

    // export const/let/var（支持多名声明 a = 1, b = 2；支持跨行）
    const reVar = /^export\s+(?:const|let|var)\s+/gm;
    while ((m = reVar.exec(src))) {
        const body = statementBody(src, m.index + m[0].length);
        for (const n of bindingNamesOf(body)) info.exportNames.add(n);
    }

    // export { a, b as c } / export { a } from './x.js'
    const reList = /export\s*\{([^}]*)\}/g;
    while ((m = reList.exec(src))) {
        for (const part of m[1].split(',')) {
            const t = part.trim(); if (!t) continue;
            const mm = t.match(/^([\w$]+)\s+as\s+([\w$]+)$/) || t.match(/^([\w$]+)$/);
            if (mm) info.exportNames.add(mm[2] || mm[1]);
        }
    }
    // export * from './x.js' / export * as ns from './x.js'
    const reStar = /export\s*\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?from\s*['"]([^'"]+)['"]/g;
    while ((m = reStar.exec(src))) {
        if (m[1]) info.exportNames.add(m[1]);
        else if (m[2].startsWith('.')) info.starFrom.push(m[2]);
    }

    // 顶层绑定（声明 + 静态导入），供动态 import 遮蔽检查
    info.topLevel = new Set();
    for (const imp of info.imports) if (imp.local) info.topLevel.add(imp.local);
    const reTopFn = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm;
    while ((m = reTopFn.exec(src))) info.topLevel.add(m[1]);
    const reTopVar = /^(?:export\s+)?(?:const|let|var)\s+/gm;
    while ((m = reTopVar.exec(src))) {
        const body = statementBody(src, m.index + m[0].length);
        for (const n of bindingNamesOf(body)) info.topLevel.add(n);
    }

    // 动态 import
    const reDyn = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(\s*)?(?:await\s+)?import\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    while ((m = reDyn.exec(src))) {
        const lineStart = src.lastIndexOf('\n', m.index - 1) + 1;
        const topLevelDecl = !/^\s/.test(src.slice(lineStart, m.index + 1)) && /^(?:export\s+)?(?:const|let|var)/.test(src.slice(lineStart));
        info.dynamicImports.push({ var: m[1], from: m[2], line: src.slice(0, m.index).split('\n').length, topLevelDecl });
    }
    info.dynamicCallCount = (src.match(/\bimport\s*\(/g) || []).length;

    info.rel = rel;
    mods.set(resolve(f), info);
}

const resolveSpec = (fromFile, spec) => {
    const base = resolve(dirname(fromFile), spec);
    for (const c of [base, base + '.js', join(base, 'index.js')]) if (mods.has(c)) return c;
    return null;
};

function collectExports(target, seen = new Set()) {
    if (seen.has(target)) return new Set();
    seen.add(target);
    const info = mods.get(target);
    const out = new Set(info.exportNames);
    for (const spec of info.starFrom || []) {
        const t = resolveSpec(target, spec);
        if (!t || !mods.has(t)) continue;
        for (const n of collectExports(t, seen)) out.add(n);
    }
    return out;
}

let problems = 0;
const report = (tag, msg) => { problems++; console.log(`[${tag}] ${msg}`); };

// --- 1/2. 静态导入绑定核验 ---
for (const [f, info] of mods) {
    for (const imp of info.imports) {
        const target = resolveSpec(f, imp.from);
        if (!target) { report('导入缺失', `${info.rel} -> ${imp.from}（文件不存在或大小写不符）`); continue; }
        if (imp.sideEffect) continue;
        const t = mods.get(target);
        if (imp.ns) continue;
        if (imp.default && !t.defaultExport) {
            report('默认导出缺失', `${info.rel} import ${imp.local} from '${imp.from}'（目标无 export default）`);
        }
        if (imp.imported) {
            const exports = collectExports(target);
            if (!exports.has(imp.imported)) {
                report('命名导出缺失', `${info.rel} import { ${imp.imported} } from '${imp.from}'（目标未导出，现有：${[...exports].slice(0, 6).join(', ')}${exports.size > 6 ? ' …' : ''}）`);
            }
        }
    }
}

// --- 3. 动态 import 遮蔽核验（对照同文件全部顶层绑定：声明 + 静态导入） ---
for (const [f, info] of mods) {
    for (const d of info.dynamicImports) {
        if (d.topLevelDecl) continue; // 顶层动态导入本身是声明，不是遮蔽
        if (info.topLevel.has(d.var)) {
            report('动态导入遮蔽', `${info.rel}:${d.line}  const ${d.var} = await import('${d.from}') 遮蔽同名顶层声明/导入`);
        }
    }
}

// --- 4. 循环依赖（DFS 找环，静态边） ---
const graph = new Map();
for (const [f, info] of mods) {
    const edges = [];
    for (const imp of info.imports) {
        const t = resolveSpec(f, imp.from);
        if (t && !edges.includes(t)) edges.push(t);
    }
    graph.set(f, edges);
}
const color = new Map();
const cycles = [];
function dfs(u, stack) {
    color.set(u, 1); stack.push(u);
    for (const v of graph.get(u) || []) {
        if (!color.get(v)) dfs(v, stack);
        else if (color.get(v) === 1) cycles.push([...stack.slice(stack.indexOf(v)), v].map((x) => relative(ROOT, x).replace(/\\/g, '/')));
    }
    stack.pop(); color.set(u, 2);
}
for (const f of mods.keys()) if (!color.get(f)) dfs(f, []);

const totalEdges = [...mods.values()].reduce((a, i) => a + i.imports.length, 0);
const boundDyn = [...mods.values()].reduce((a, i) => a + i.dynamicImports.length, 0);
const allDyn = [...mods.values()].reduce((a, i) => a + i.dynamicCallCount, 0);
console.log(`\n文件总数: ${files.length}`);
console.log(`静态导入边: ${totalEdges}`);
console.log(`动态导入: 绑定 ${boundDyn} / 调用 ${allDyn}`);
console.log(`循环依赖: ${cycles.length ? cycles.map((c) => c.join(' -> ')).join(' | ') : '无'}`);
console.log(problems === 0 ? '\n结论: 加载链体检全部通过' : `\n结论: 发现 ${problems} 处问题`);
if (problems > 0) process.exitCode = 1;
