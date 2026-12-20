#!/usr/bin/env node
/**
 * gen-dstts.js — DeepSeek TTS 第二语音包生成器
 *
 * 目标：为字库全部内容（单字+组词+通关语）生成 DeepSeek TTS 语音包，
 *       输出到 audio2/（单字 audio2/<字>.mp3，组词 audio2/words/<词>.mp3），
 *       与现有 audio/（Edge TTS 包）并列，前端可切换「经典包 / DeepSeek 包」。
 *
 * 用法：
 *   export DEEPSEEK_API_KEY=sk-xxxx
 *   node tools/gen-dstts.js --dry          # 试运行：只列任务与成本，不花钱
 *   node tools/gen-dstts.js --limit 20     # 最多生成 20 个（试水）
 *   node tools/gen-dstts.js                # 全量
 *
 * 计费：汉字 2 字符，其他 1 字符；每万字符 1.5 元（5折价）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/* ---------------- 配置 ---------------- */
const API_URL = 'https://api.deepseek.com/v1/tools/tts';
const VOICE_ID = process.env.DS_VOICE || 'stella';   // stella=海星女声（用户已选）| tide=暗潮男声
const OUT_ROOT = path.join(__dirname, '..', 'audio2'); // 第二语音包根目录
const PHRASES = ['全部完成真棒', '太厉害了全部答对'];    // 通关语音
const CONCURRENCY = 30;
const RETRY_MAX = 3;
const SAMPLE_RATE = 24000;
const MP3_KBPS = 48;
const TMP_DIR = '/tmp/dstts_tmp';

/* ---------------- 参数 ---------------- */
const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const LIMIT = (() => { const i = args.indexOf('--limit'); return i >= 0 ? parseInt(args[i+1],10) : 0; })();

if (!process.env.DEEPSEEK_API_KEY && !DRY) {
  console.error('❌ 缺少 DEEPSEEK_API_KEY');
  process.exit(1);
}
const API_KEY = process.env.DEEPSEEK_API_KEY || '';

/* ---------------- 字库 ---------------- */
const vm = require('vm');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','zku-data.js'),'utf8') + ';this.__ZKU=ZKU;', ctx);
const ZKU = ctx.__ZKU;
if (!ZKU) { console.error('❌ ZKU 解析失败'); process.exit(1); }

/* ---------------- 工具 ---------------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isHanzi = c => /^[\u4E00-\u9FFF\u3400-\u4DBF]$/.test(c);
function bill(s){ let n=0; for(const ch of s) n += isHanzi(ch)?2:1; return n; }

/* ---------------- 任务清单 ---------------- */
function collectTasks(){
  const tasks = [], seen = new Set();
  const add = (kind, text) => {
    if(!text) return;
    if(kind==='char' && !isHanzi(text)) return;
    const rel = kind==='char' ? `audio2/${text}.mp3` : `audio2/words/${text}.mp3`;
    if(seen.has(rel)) return;
    seen.add(rel);
    /* ★ 断点续跑：已存在的 mp3 跳过，不重复计费 */
    if(fs.existsSync(path.join(OUT_ROOT, rel.replace('audio2/','')))) return;
    tasks.push({ kind, text, rel, abs: path.join(OUT_ROOT, rel.replace('audio2/','')) });
  };
  Object.keys(ZKU).forEach(g => {
    (ZKU[g]||[]).forEach(r => { add('char', r[0]); add('word', r[2]); });
  });
  PHRASES.forEach(p => add('word', p));
  return tasks;
}

/* ---------------- TTS 调用（curl 子进程版：proot 下 Node fetch 高并发不稳定，curl 实测稳定）---------------- */
const { spawn } = require('child_process');
function curlTTS(text){
  return new Promise((resolve, reject) => {
    const outPath = path.join(TMP_DIR, `req_${process.pid}_${Math.random().toString(36).slice(2,8)}.wav`);
    const body = JSON.stringify({ text, voice_id: VOICE_ID, format: 'wav', filter_markdown: false });
    const p = spawn('curl', [
      '-s','--show-error','--max-time','60',
      '-X','POST', API_URL,
      '-H', `Authorization: Bearer ${API_KEY}`,
      '-H', 'Content-Type: application/json',
      '-d', body,
      '-o', outPath,
      '-w', '%{http_code}'
    ]);
    let stdout = '', stderr = '';
    p.stdout.on('data', d => stdout += d);
    p.stderr.on('data', d => stderr += d);
    const killer = setTimeout(() => { try{ p.kill('SIGKILL'); }catch(e){} }, 70000);
    p.on('close', code => {
      clearTimeout(killer);
      const httpCode = parseInt((stdout||'').trim(), 10);
      const done = () => {
        try { fs.unlinkSync(outPath); } catch(e){}
      };
      if(code !== 0 || !httpCode){
        done();
        return reject(new Error(`curl失败 code=${code} ${stderr.slice(0,100)}`));
      }
      if(httpCode !== 200){
        let msg = '';
        try { msg = JSON.parse(fs.readFileSync(outPath,'utf8')).error.message || ''; } catch(e){}
        done();
        const e = new Error(`HTTP ${httpCode} ${msg.slice(0,100)}`);
        e.status = httpCode;
        return reject(e);
      }
      const buf = fs.readFileSync(outPath);
      done();
      if(buf.length < 100) return reject(new Error(`响应过小(${buf.length}B)`));
      resolve(buf);
    });
  });
}
const callTTS = curlTTS;

/* ---------------- 转码 ---------------- */
function wavToMp3(wavBuf, outAbs){
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const wavPath = path.join(TMP_DIR, 'cur.wav');
  fs.writeFileSync(wavPath, wavBuf);
  execFileSync('ffmpeg', ['-y','-loglevel','error','-i',wavPath,
    '-ar',String(SAMPLE_RATE),'-ac','1','-codec:a','libmp3lame','-b:a',`${MP3_KBPS}k`, outAbs]);
  if(fs.statSync(outAbs).size < 200) throw new Error('mp3过小');
}

/* ---------------- 主流程 ---------------- */
async function main(){
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const tasks = collectTasks();
  const totalChars = tasks.reduce((s,t)=>s+bill(t.text),0);
  console.log(`📋 待生成 ${tasks.length} 个（单字 ${tasks.filter(t=>t.kind==='char').length} / 组词 ${tasks.filter(t=>t.kind==='word').length}）`);
  console.log(`💰 计费字符 ${totalChars} ≈ ${(totalChars/10000*1.5).toFixed(2)} 元（5折价）· 音色 ${VOICE_ID} · 并发 ${CONCURRENCY}`);
  if(DRY){
    console.log('\n前 10 个任务:');
    tasks.slice(0,10).forEach(t=>console.log(`  [${t.kind}] ${t.text} → ${t.rel}`));
    console.log('（--dry 未调用 API）'); return;
  }
  const runList = LIMIT>0 ? tasks.slice(0, Math.min(LIMIT, tasks.length)) : tasks;
  console.log(`🚀 本次生成 ${runList.length} 个\n`);
  let ok=0, fail=0, done=0, idx=0;
  const failures=[], t0=Date.now();
  async function worker(){
    while(true){
      const i = idx++;
      if(i >= runList.length) return;
      const t = runList[i];
      let lastErr=null;
      for(let a=1; a<=RETRY_MAX; a++){
        try{
          const wav = await callTTS(t.text);
          wavToMp3(wav, t.abs);
          ok++; done++;
          if(done%25===0 || done===runList.length){
            const el=((Date.now()-t0)/1000).toFixed(0);
            const cost=(runList.slice(0,done).reduce((s,x)=>s+bill(x.text),0)/10000*1.5).toFixed(2);
            console.log(`  进度 ${done}/${runList.length} · 成功${ok} 失败${fail} · ${el}s · 已花≈${cost}元`);
          }
          break;                      /* ★ 本任务完成，取下一个任务（原为 return，导致每 worker 只跑 1 个） */
        }catch(e){
          lastErr=e;
          if(e.status===401||e.status===402){ console.error(`\n❌ 致命(${e.status}): ${e.message}`); process.exit(2); }
          await sleep(e.status===429 ? 3000*a : 800*a);
        }
      }
      if(lastErr && !lastErr.__retried){ /* 重试耗尽 */ }
      /* 重试耗尽仍未成功 */
      if(lastErr){
        fail++; done++;
        failures.push({text:t.text, rel:t.rel, err:String(lastErr&&lastErr.message)});
        console.error(`  ✗ ${t.rel} — ${lastErr&&lastErr.message}`);
      }
    }
  }
  await Promise.all(Array.from({length:CONCURRENCY}, worker));
  console.log(`\n===== 完成：成功 ${ok} · 失败 ${fail} =====`);
  if(failures.length){
    fs.writeFileSync(path.join(__dirname,'..','dstts-failures.json'), JSON.stringify(failures,null,2));
    console.log('失败清单 → dstts-failures.json（重跑自动补齐）');
  }
}
main().catch(e=>{ console.error('❌', e.message); process.exit(1); });
