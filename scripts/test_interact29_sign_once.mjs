// interact.29/stash4：常驻标牌恒为一组，现位于互动页台词区以上（提醒页已删）
import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..'); let n=0;
import { harness } from './test_harness.mjs';
const { ok, count } = harness();
const s=fs.readFileSync(path.join(root,'src/js/panel/page_interact.js'),'utf8');
const remind=fs.readFileSync(path.join(root,'src/js/panel/page_remind.js'),'utf8');
const cnt=(re)=>(s.match(re)||[]).length;
ok(cnt(/常驻标牌<\/div>/g)===1,'标牌块恒为1');
ok(cnt(/id="sign-phrases-text"/g)===1,'文本框恒为1');
ok(cnt(/id="sign-phrases-save"/g)===1,'保存按钮恒为1');
ok(cnt(/id="sign-phrases-reset"/g)===1,'恢复按钮恒为1');
ok(s.indexOf('常驻标牌</div>')<s.indexOf('section-title">台词自定义'),'在台词区以上');
ok(!remind.includes('sign-phrases'),'提醒页无残留副本');
ok(cnt(/sign-phrases-save'\)/g)===1,'保存绑定只一份');
ok(s.includes('PS.cfg.pet.sign_phrases = lines.length'),'保存照常');
ok(s.includes('PS.cfg.pet.sign_phrases = SIGN_PHRASES.slice()'),'恢复默认照常');
console.log(`test_interact29_sign_once: ${count()} assertions passed`);
