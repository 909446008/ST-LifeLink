#!/usr/bin/env node
/**
 * 发布前编码自检：拦截 UTF-8 BOM 与无法解析的 JSON。
 * 用法：node scripts/check-encoding.mjs
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
const problems = [];

for (const file of files) {
    let buf;
    try {
        buf = readFileSync(file);
    } catch {
        continue;
    }
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
        problems.push(`${file}: 含 UTF-8 BOM`);
    }
    if (file.endsWith('.json')) {
        try {
            JSON.parse(buf.toString('utf8'));
        } catch (err) {
            problems.push(`${file}: JSON 解析失败 (${err.message})`);
        }
    }
}

if (problems.length) {
    console.error('编码自检未通过：');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
}
console.log(`编码自检通过：${files.length} 个文件`);
