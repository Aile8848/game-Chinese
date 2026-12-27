#!/usr/bin/env node
/**
 * trim-tail-silence.js — 批量剪掉 mp3 尾部静音（保留 0.12s 自然余韵）
 * 用法: node tools/trim-tail-silence.js <目录>   （对目录内全部 mp3 原地重写）
 * 原理: ffmpeg silenceremove 从尾部移除静音（阈值 -45dB，最短 0.15s，保留 0.12s）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = process.argv[2];
if (!dir || !fs.existsSync(dir)) { console.error('用法: node tools/trim-tail-silence.js <目录>'); process.exit(1); }
const THRESH = '-45dB', KEEP = '0.12', TMP = '/tmp/trim_cur.mp3';
const files = [];
(function walk(d){ for(const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()) walk(p); else if(e.name.endsWith('.mp3')) files.push(p); } })(dir);

let n=0, saved=0, t0=Date.now();
for(const f of files){
  try{
    execFileSync('ffmpeg',['-y','-loglevel','error','-i',f,
      '-af',`silenceremove=start_periods=0:stop_periods=1:stop_threshold=${THRESH}:stop_duration=0.15:stop_silence=${KEEP}`,
      '-c:a','libmp3lame','-b:a','48k','-ar','24000','-ac','1',TMP]);
    const o=fs.statSync(f).size, w=fs.statSync(TMP).size;
    if(w>400 && w<o){ fs.copyFileSync(TMP,f); n++; saved+=o-w; }
  }catch(e){ console.error('✗', f, e.message.slice(0,60)); }
  if(n%500===0 && n>0) console.log(`  进度 ${n}/${files.length} · 已节省 ${Math.round(saved/1024)}KB · ${((Date.now()-t0)/1000).toFixed(0)}s`);
}
console.log(`✓ 完成: 处理 ${n}/${files.length} 个, 共节省 ${Math.round(saved/1024)}KB · ${((Date.now()-t0)/1000).toFixed(0)}s`);
