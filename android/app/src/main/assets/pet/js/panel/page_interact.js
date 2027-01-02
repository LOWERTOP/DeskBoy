// 设置面板：头部互动（玩法说明 / 开关 / 阈值 / 台词自定义 / 动作映射 / 统计）
import { bridge } from '../bridge.js';
import { fmtDuration, loadConfig } from '../config.js';
import { SIGN_PHRASES } from '../engine/constants.js';
import { PS, esc, toast, scheduleSave, saveNow, switchHtml, openModalDialog, save } from './store.js';
import {
  INTERACT_LINE_CATS, INTERACT_LINE_LABELS, INTERACT_ACTION_SLOTS,
  normalizeInteractConfig, normalizeLineList, effectiveInteractLines, mergeStatSnapshot,
} from '../shared/interact_logic.js';
import {
  FEED_ITEMS, FEED_CUSTOM_PREFIX, FEED_ZIP_MAX_BYTES, FEED_IMG_MAX_BYTES, matchFeedZipEntry,
} from '../shared/feed_logic.js';
import { parseZipBlob } from '../shared/zip.js';
import { friendlyFeedZipError } from '../shared/import_error.js';

// 喂食物件图替换：zip 按约定文件名匹配 / 单图选择 / 恢复默认。
// 自定义图存 localStorage dataURL（面板与桌宠同源共享），不进 pet.ini。
function bindFeedItems(scope) {
  const rows = scope.querySelector('#feed-item-rows');
  const fileInput = scope.querySelector('#feed-file');
  if (!rows || !fileInput) return;
  let singleKey = '';
  const hasCustom = key => { try { return !!localStorage.getItem(FEED_CUSTOM_PREFIX + key); } catch (_) { return false; } };
  const renderRows = () => {
    rows.innerHTML = FEED_ITEMS.map(it => `
      <div class="row"><div class="grow"><div class="label">${it.label}</div>
      <div class="desc">${it.file}${hasCustom(it.key) ? ' · 已自定义' : ' · 内置图'}</div></div>
      <button class="btn ghost" data-feed-one="${it.key}">选图替换</button></div>`).join('');
    rows.querySelectorAll('[data-feed-one]').forEach(btn => {
      btn.addEventListener('click', () => {
        singleKey = btn.dataset.feedOne;
        fileInput.accept = 'image/png,image/webp,image/jpeg';
        fileInput.click();
      });
    });
  };
  renderRows();
  const saveImg = (key, blob) => new Promise((resolve, reject) => {
    if (blob.size > FEED_IMG_MAX_BYTES) { reject(new Error('too-large')); return; }
    const rd = new FileReader();
    rd.onload = () => {
      try { localStorage.setItem(FEED_CUSTOM_PREFIX + key, String(rd.result)); resolve(); }
      catch (_) { reject(new Error('too-large')); }
    };
    rd.onerror = () => reject(new Error('read'));
    rd.readAsDataURL(blob);
  });
  const zipBtn = scope.querySelector('#feed-zip-btn');
  if (zipBtn) zipBtn.addEventListener('click', () => {
    singleKey = '';
    fileInput.accept = '.zip,application/zip';
    fileInput.click();
  });
  const resetBtn = scope.querySelector('#feed-reset-btn');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    for (const it of FEED_ITEMS) { try { localStorage.removeItem(FEED_CUSTOM_PREFIX + it.key); } catch (_) {} }
    renderRows();
    toast('已恢复默认物件图');
  });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      if (singleKey) {
        await saveImg(singleKey, f);
        toast('物件图已替换，下次喷洒生效');
      } else {
        if (f.size > FEED_ZIP_MAX_BYTES) { toast(friendlyFeedZipError('zip-too-large'), 4200); return; }
        let entries;
        try { entries = await parseZipBlob(f); }
        catch (_) { toast(friendlyFeedZipError('not-zip'), 4200); return; }
        let done = 0; let firstErr = '';
        for (const en of entries) {
          const m = matchFeedZipEntry(en.path, en.data.byteLength);
          if (m.error) { if (!firstErr && m.error !== 'skip') firstErr = m.error; continue; }
          await saveImg(m.key, new Blob([en.data], { type: 'image/png' }));
          done++;
        }
        if (done) toast(`已替换 ${done} 个物件图，下次喷洒生效`);
        else toast(friendlyFeedZipError(firstErr || 'unknown-name'), 5200);
      }
    } catch (err) {
      toast(friendlyFeedZipError(err && err.message === 'too-large' ? 'too-large' : ''), 4200);
    }
    renderRows();
  });
}


const SLOT_LABELS = {
  poke: '戳头动作', pet: '摸头动作', press: '按压动作',
  angry: '连戳警告动作', cry: '哭泣动作',
  shot: '截图动作', power: '接通电源动作', lowbatt: '电量低动作', findme: '双击Ctrl找我动作', feed: '喂食动作', catch: '双手接住动作',
};
// 桌面专属互动（安卓无截图入口，整组隐藏；电源/拔电/低电量安卓已接电池广播，两端都显示）
const DESKTOP_ONLY_SWITCHES = ['shot', 'findme', 'catch'];
const DESKTOP_ONLY_SLOTS = ['shot', 'findme', 'catch'];
const DESKTOP_ONLY_LINES = ['shot', 'findme', 'catch'];
const SWITCH_ROWS = [
  ['enabled', '互动总开关', '关闭后戳/按压/摸头全部停用，手势回到原来的拖拽、圆环与长按'],
  ['poke', '戳头 / 戳身体', '轻点头部或身体时给反馈'],
  ['press', '按压头部', '按住头部不动触发抗议'],
  ['pet', '摸头', '在头部往复抚摸冒爱心（桌面悬停划过也算）'],
  ['shot', '截图互动', '按下截图快捷键/立即截图时切换截图动作，编辑期间保持、关窗后保持一会儿再切回'],
  ['power', '接通电源', '插上电源时切换动作并说话'],
  ['unplug', '拔掉电源', '拔掉电源时也提醒（默认关，怕吵）'],
  ['lowbatt', '电量低提醒', '电量跌破阈值且未接电源时提醒一次，充电回升后重置'],
  ['findme', '双击 Ctrl 找我', '找不到他时连按两次 Ctrl（左右都算），他会说话并切到找我动作；只听 Ctrl，不记录其他按键'],
  ['feed', '喂食喷洒', '默认关。开启后每隔一段时间他向四周喷出小零食，在时限内逐个拖到他身上喂完有奖励台词，超时也会说话；间隔/个数/时限在阈值区调'],
  ['catch', '拖图接住', '电脑端拖图片到他身上入暂存时说话，可在下方动作映射绑双手接住动作'],
  ['grab', '抓起', '被拎起拖拽时说话'],
  ['throw', '抛飞', '被甩出去抛飞时说话'],
  ['land', '落地', '抛飞落地时说话'],
  ['typing', '打字台词', '开始打字时说话（打字动作本身在动作页绑）'],
  ['music', '听歌台词', '开始听歌时说话'],
  ['hover', '悬停台词', '鼠标悬停他身上时说话'],
  ['doze', '犯困台词', '切到犯困动作时说话'],
  ['remind', '提醒台词', '提醒举牌时额外弹气泡（默认台词为空，只举牌）'],
  ['escalate', '连戳升级', '短时间连戳先警告、再哭；关闭后连戳只按单戳反馈'],
  ['bubble', '台词气泡', '关闭后只做动作和特效，不弹文字'],
  ['particles', '爱心 / 泪珠特效', '关闭后摸头不冒爱心、哭不掉泪珠（粒子与角色助手选区一起关）'],
  ['fxEmotion', '情绪特效', '脸红、青筋、怒气蒸汽、问号、惊叹号；每个选区何时触发在角色助手「特效」页设'],
  ['fxAmbient', '氛围特效', '雪花、落叶、樱花、星星闪烁、光晕、呼吸气泡'],
  ['fxFeedback', '反馈特效', '点击波纹、落地弹跳圈、拖拽残影'],
];

function cfg() {
  PS.cfg.pet.interact = normalizeInteractConfig(PS.cfg.pet.interact);
  return PS.cfg.pet.interact;
}

function lineSource(cat) {
  const c = cfg();
  if (Object.prototype.hasOwnProperty.call(c.lines, cat)) return '你已自定义';
  const charLines = PS.activeChar && PS.activeChar.interactLines;
  if (charLines && Object.prototype.hasOwnProperty.call(charLines, cat)) return '角色包自带';
  return '全局默认';
}

/**
 * 互动统计实时刷新：面板与桌宠是两个独立窗口，统计变化没有事件回传，
 * 原先只有打开面板时读一次。桌面：面板打开期间每 1s 发 stat-request，
 * 主宠回 pet-stat 当前值（落盘是 20s 一次，只回读配置会跳变）；安卓：
 * 每 2s 回读配置统计段。只更新数字不整页重绘；合并取大不回退，并写回
 * PS.cfg.stat 防面板保存覆盖。定时器/监听在 store.render 统一清理，
 * 面板关闭/切页不常驻。
 */
function startStatSync(scope) {
  if (PS.statSyncTimer) clearInterval(PS.statSyncTimer);
  if (PS.statSyncOff) { PS.statSyncOff(); PS.statSyncOff = null; }
  const applyStat = next => {
    if (!next || PS.page !== 'interact') return;
    const st = mergeStatSnapshot(PS.cfg.stat, next);
    PS.cfg.stat = st;
    const values = {
      secs: fmtDuration(st.secs || 0),
      keys: String(st.keys | 0), touch: String(st.touch | 0),
      poke: String(st.poke | 0), pet: String(st.pet | 0),
      press: String(st.press | 0), cry: String(st.cry | 0),
      shots: String(st.shots | 0), power: String(st.power | 0), lowbatt: String(st.lowbatt | 0), findme: String(st.findme | 0),
      feed: String(st.feed | 0), feedwin: String(st.feedwin | 0),
      catch: String(st.catch | 0), grab: String(st.grab | 0), throw: String(st.throw | 0), land: String(st.land | 0),
    };
    for (const [k, v] of Object.entries(values)) {
      const el = scope.querySelector(`[data-stat="${k}"]`);
      if (el && el.textContent !== v) el.textContent = v;
    }
  };
  if (bridge.isAndroid()) {
    PS.statSyncTimer = setInterval(async () => {
      if (PS.page !== 'interact' || document.hidden) return;
      try { applyStat(loadConfig(await bridge.loadConfig(), []).stat); } catch (e) { /* 下轮再试 */ }
    }, 2000);
    return;
  }
  const offStat = bridge.on('pet-stat', applyStat);
  const offFeed = bridge.on('feed-status', s => {
    if (!s || PS.page !== 'interact') return;
    const el = scope.querySelector('#feed-status-text');
    if (!el) return;
    const mmss = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    el.textContent = s.phase === 'off' ? '喂食喷洒未开启（先开上方开关）'
      : s.phase === 'active' ? `喷洒进行中，还剩 ${s.left | 0} 个，${s.remainSec | 0} 秒超时`
      : s.remainSec > 0 ? `下次喷洒约 ${mmss(s.remainSec)} 后`
      : s.reason ? `已到点，被抑制：${s.reason}，忙完自动补喷`
      : '已到点，马上喷洒';
  });
  PS.statSyncOff = () => { offStat(); offFeed(); };
  const ask = () => {
    if (PS.page !== 'interact' || document.hidden) return;
    bridge.emit('panel-cmd', { cmd: 'stat-request' }).catch(() => {});
  };
  ask();
  PS.statSyncTimer = setInterval(ask, 1000);
}

export function renderInteract() {
  return {
    html() {
      const c = cfg();
      const eff = effectiveInteractLines(c.lines, PS.activeChar && PS.activeChar.interactLines);
      const st = PS.cfg.stat || {};
      const mobile = bridge.isAndroid();
      const actions = (PS.activeChar && PS.activeChar.actions) || [];
      const p = PS.cfg.pet;
      const off = !c.enabled;
      const dep = off ? ' disabled aria-disabled="true"' : '';
      const depSec = 'section setting-group ia-dep' + (off ? ' ia-disabled' : '');
      return `
      <div class="section setting-group">
        <div class="section-title">互动统计</div>
        <div class="grid2">
          <div class="row"><div class="grow"><div class="label">今日陪伴</div></div><b data-stat="secs">${fmtDuration(st.secs || 0)}</b></div>
          <div class="row"><div class="grow"><div class="label">敲键次数</div></div><b data-stat="keys">${st.keys | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">摸头次数</div></div><b data-stat="touch">${st.touch | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">戳过</div></div><b data-stat="poke">${st.poke | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">摸过头</div></div><b data-stat="pet">${st.pet | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">按压过</div></div><b data-stat="press">${st.press | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">戳哭过</div></div><b data-stat="cry">${st.cry | 0}</b></div>
          ${mobile ? '' : `
          <div class="row"><div class="grow"><div class="label">截图次数</div></div><b data-stat="shots">${st.shots | 0}</b></div>`}
          <div class="row"><div class="grow"><div class="label">接通电源</div></div><b data-stat="power">${st.power | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">电量低提醒</div></div><b data-stat="lowbatt">${st.lowbatt | 0}</b></div>
          ${mobile ? '' : `<div class="row"><div class="grow"><div class="label">双击Ctrl找我</div></div><b data-stat="findme">${st.findme | 0}</b></div>`}
          <div class="row"><div class="grow"><div class="label">喂食局数</div></div><b data-stat="feed">${st.feed | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">喂食成功</div></div><b data-stat="feedwin">${st.feedwin | 0}</b></div>
          ${mobile ? '' : `<div class="row"><div class="grow"><div class="label">拖图接住</div></div><b data-stat="catch">${st.catch | 0}</b></div>`}
          <div class="row"><div class="grow"><div class="label">抓起次数</div></div><b data-stat="grab">${st.grab | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">抛飞次数</div></div><b data-stat="throw">${st.throw | 0}</b></div>
          <div class="row"><div class="grow"><div class="label">落地次数</div></div><b data-stat="land">${st.land | 0}</b></div>
        </div>
      </div>
      <div class="section setting-group">
        <div class="section-title">开关</div>
        ${SWITCH_ROWS.filter(([k]) => !mobile || !DESKTOP_ONLY_SWITCHES.includes(k)).map(([k, label, desc]) => k === 'enabled' ? `
        <div class="row"><div class="grow"><div class="label">${label}</div><div class="desc">${desc}</div></div>${switchHtml(!!c[k], 'interact:' + k)}</div>` : `
        <div class="row ia-dep-row${off ? ' ia-disabled' : ''}"><div class="grow"><div class="label">${label}</div><div class="desc">${desc}</div></div>${switchHtml(!!c[k], 'interact:' + k, off).replace('data-tag=', 'data-ia-dep data-tag=')}</div>`).join('')}
        ${mobile ? '' : `
        <div class="row"><div class="grow"><div class="label">贴边偷看</div><div class="desc">靠近屏幕四边时半露头偷偷眨眼，点击或拖出即恢复</div></div>${switchHtml(!!p.snap_edge, 'snap_edge')}</div>
`}
        <div class="row"><div class="grow"><div class="label">犯困冒 Z</div><div class="desc">犯困、打盹时头顶飘出 Z 气泡</div></div>${switchHtml(p.zzz !== 0, 'zzz')}</div>
        ${mobile ? '' : `
        <div class="row"><div class="grow"><div class="label">围观新建文件夹</div><div class="desc">桌面新建文件夹时偷偷传送过来围观（支持 OneDrive 重定向桌面）</div></div>${switchHtml(!!p.peek_folder, 'peek_folder')}</div>
        <div class="row"><div class="grow"><div class="label">多只大壮</div><div class="desc">同屏显示的总数量（1 = 仅当前本体，2~6 = 额外放出同伴）；点任意一只都能出菜单，动作与皮肤尽量不重复</div></div>
          <div class="seg" id="inst-seg">
            ${[1, 2, 3, 4, 5, 6].map(n => `<button data-n="${n}" class="${(p.instances | 0) + 1 === n ? 'active' : ''}" aria-pressed="${(p.instances | 0) + 1 === n}" aria-label="同屏 ${n} 只">${n}</button>`).join('')}
          </div>
        </div>
        <div class="row${(p.instances | 0) <= 0 ? ' ia-disabled' : ''}" id="inst-collide-row"><div class="grow"><div class="label">多只物理碰撞</div><div class="desc">开启后多只大壮不能重叠，会互相推开；关闭后可以叠放在一起</div></div>${switchHtml(p.inst_collide !== 0, 'inst_collide', (p.instances | 0) <= 0)}</div>`}
      </div>
      <div class="${depSec}">
        <div class="section-title">阈值</div>
        <div class="row"><div class="grow"><div class="label">连戳警告次数</div><div class="desc">2.5 秒内连戳到此次数先警告（2~20）</div></div>
          <input class="input num-inline" type="number" id="ia-warn" data-ia-dep${dep} min="2" max="20" step="1" value="${c.warnAt}"></div>
        <div class="row"><div class="grow"><div class="label">连戳哭泣次数</div><div class="desc">继续连戳到此次数就哭，必须大于警告次数（≤30）</div></div>
          <input class="input num-inline" type="number" id="ia-cry" data-ia-dep${dep} min="3" max="30" step="1" value="${c.cryAt}"></div>
        <div class="row"><div class="grow"><div class="label">按压时长（秒）</div><div class="desc">按住头不动多久触发抗议（0.3~2）</div></div>
          <input class="input num-inline" type="number" id="ia-press" data-ia-dep${dep} min="0.3" max="2" step="0.1" value="${c.pressDur}"></div>
        ${mobile ? '' : `
        <div class="row"><div class="grow"><div class="label">打字结束保持时长（秒）</div><div class="desc">停打后打字表情保持这么久再切回原动作，默认 3 秒；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="typing-hold" step="0.5" min="0" value="${Number.isFinite(Number(p.typing_hold)) && Number(p.typing_hold) > 0 ? Number(p.typing_hold) : 3}" aria-label="打字结束保持时长秒"></div>
        <div class="row"><div class="grow"><div class="label">截图结束保持时长（秒）</div><div class="desc">截图关窗后截图表情保持这么久再切回原动作，默认 3 秒；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="shot-hold" data-ia-dep${dep} step="0.5" min="0" value="${Number.isFinite(Number(p.shot_hold)) && Number(p.shot_hold) > 0 ? Number(p.shot_hold) : 3}" aria-label="截图结束保持时长秒"></div>`}
        <div class="row"><div class="grow"><div class="label">电源事件保持时长（秒）</div><div class="desc">接通电源/电量低动作保持这么久再切回原动作，默认 4 秒；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="power-hold" data-ia-dep${dep} step="0.5" min="0" value="${Number.isFinite(Number(p.power_hold)) && Number(p.power_hold) > 0 ? Number(p.power_hold) : 4}" aria-label="电源事件保持时长秒"></div>
        <div class="row"><div class="grow"><div class="label">低电量阈值（%）</div><div class="desc">电量跌破此值且未接电源时提醒一次，默认 20；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="lowbatt-pct" data-ia-dep${dep} step="1" min="0" value="${Number.isFinite(Number(p.lowbatt_pct)) && Number(p.lowbatt_pct) > 0 ? Number(p.lowbatt_pct) : 20}" aria-label="低电量阈值百分比"></div>
        ${mobile ? '' : `<div class="row"><div class="grow"><div class="label">双击 Ctrl 间隔（毫秒）</div><div class="desc">两次按下 Ctrl 间隔不超过此值算双击，默认 400；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="findme-gap" data-ia-dep${dep} step="50" min="0" value="${Number.isFinite(Number(p.findme_gap_ms)) && Number(p.findme_gap_ms) > 0 ? Number(p.findme_gap_ms) : 400}" aria-label="双击Ctrl间隔毫秒"></div>`}
        <div class="row"><div class="grow"><div class="label">喂食间隔（分钟）</div><div class="desc">每隔这么久喷一次小零食，默认 10 分钟；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="feed-interval" data-ia-dep${dep} step="1" min="0" value="${Number.isFinite(Number(p.feed_interval_min)) && Number(p.feed_interval_min) > 0 ? Number(p.feed_interval_min) : 10}" aria-label="喂食间隔分钟"></div>
        <div class="row"><div class="grow"><div class="label">喂食喷出个数</div><div class="desc">每次喷出几个小零食，默认 8 个；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="feed-count" data-ia-dep${dep} step="1" min="0" value="${Number.isFinite(Number(p.feed_count)) && Number(p.feed_count) > 0 ? Math.round(Number(p.feed_count)) : 8}" aria-label="喂食喷出个数"></div>
        <div class="row"><div class="grow"><div class="label">喂食时限（秒）</div><div class="desc">喷出后这么久内喂完算成功，默认 60 秒；可填任意正数，上限自设不钳制</div></div><input class="input num-inline" type="number" id="feed-limit" data-ia-dep${dep} step="5" min="0" value="${Number.isFinite(Number(p.feed_limit_sec)) && Number(p.feed_limit_sec) > 0 ? Number(p.feed_limit_sec) : 60}" aria-label="喂食时限秒"></div>
        ${p.dev_overlay ? `
        <div class="row"><div class="grow"><div class="label">喂食诊断（开发者模式）</div><div class="desc" id="feed-status-text">${mobile ? '安卓暂不回传倒计时，可点右侧手动喷一次验证' : '读取中…'}</div></div><button class="btn ghost" id="feed-now-btn" data-ia-dep${dep}>立即喷一次</button></div>` : ''}
      </div>
      <div class="section setting-group">
        <div class="section-title">常驻标牌</div>
        <div class="hint" style="margin-bottom:6px">举牌作为日常动作时轮换显示的文案，每行一条。</div>
        <textarea class="input" id="sign-phrases-text" rows="5" placeholder="每行一条标牌文案">${esc((Array.isArray(PS.cfg.pet.sign_phrases) && PS.cfg.pet.sign_phrases.length ? PS.cfg.pet.sign_phrases : SIGN_PHRASES).join('\n'))}</textarea>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn primary" id="sign-phrases-save">保存标牌文案</button>
          <button class="btn ghost" id="sign-phrases-reset">恢复默认</button>
        </div>
      </div>
      <div class="${depSec}">
        <div class="section-title">台词自定义</div>
        <div class="hint" style="margin-bottom:8px">每类一行一句，触发时随机抽一句；清空某一类 = 那类只做动作不弹气泡。保存后立即生效不用重启。角色包自带台词时先用角色的，你改过之后以你为准。</div>
        ${INTERACT_LINE_CATS.filter(cat => !mobile || !DESKTOP_ONLY_LINES.includes(cat)).map(cat => `
        <div style="margin-bottom:10px">
          <div class="label" style="font-size:13px;font-weight:600">${INTERACT_LINE_LABELS[cat]} <span class="chip" data-line-src="${cat}">${lineSource(cat)}</span></div>
          <textarea class="input" id="ia-lines-${cat}" data-ia-dep${dep} rows="3" maxlength="1300"
            placeholder="${cat === 'pet' ? '默认不说话，想让他摸头时也开口就写在这里，每行一句' : '每行一句，清空则不弹气泡'}"
            style="width:100%;box-sizing:border-box;margin-top:4px">${esc((eff[cat] || []).join('\n'))}</textarea>
        </div>`).join('')}
        <div class="btn-row">
          <button class="btn primary" id="ia-lines-save" data-ia-dep${dep}>保存台词</button>
          <button class="btn ghost" id="ia-lines-reset" data-ia-dep${dep}>恢复默认台词</button>
        </div>
      </div>
      <div class="${depSec}">
        <div class="section-title">动作映射</div>
        <div class="hint" style="margin-bottom:8px">每个互动播哪个动作，在这里直接选；选「跟随角色绑定」用角色包自己的设定。</div>
        ${INTERACT_ACTION_SLOTS.filter(slot => !mobile || !DESKTOP_ONLY_SLOTS.includes(slot)).map(slot => `
        <div class="row"><div class="grow"><div class="label">${SLOT_LABELS[slot]}</div></div>
          <select class="select" id="ia-act-${slot}" data-ia-dep${dep} style="max-width:55%">
            <option value="" ${!c.actions[slot] ? 'selected' : ''}>跟随角色绑定</option>
            ${actions.map(a => `<option value="${esc(a.id)}" ${c.actions[slot] === a.id ? 'selected' : ''}>${esc(a.label || a.id)}</option>`).join('')}
          </select></div>`).join('')}
      </div>
      <div class="${depSec}">
        <div class="section-title">喂食物件图</div>
        <div class="hint" style="margin-bottom:8px">内置小蛋糕/骨头/果冻/薯片/巧克力/口香糖/棒棒糖。可导入物件 zip 按文件名自动替换（cake.png、bone.png、jelly.png、chips.png、chocolate.png、gum.png、lollipop.png，透明 PNG 最好），也可逐个选图替换；包里放什么图就换什么，程序只认文件名。</div>
        <div class="btn-row">
          <button class="btn primary" id="feed-zip-btn" data-ia-dep${dep}>导入物件 zip</button>
          <button class="btn ghost" id="feed-reset-btn" data-ia-dep${dep}>恢复默认物件图</button>
        </div>
        <div id="feed-item-rows" style="margin-top:8px"></div>
        <input type="file" id="feed-file" accept=".zip,image/png,image/webp,image/jpeg" hidden>
      </div>
      <div class="section">
        <div class="btn-row">
          <button class="btn" id="ia-guide-btn">查看玩法说明</button>
        </div>
      </div>`;
    },
    bind(scope) {
      const c = cfg();
      startStatSync(scope);
      // 首次打开互动页只落盘已读标记，不弹窗打扰；玩法说明改按钮点击查看
      if (!c.seenGuide) {
        c.seenGuide = 1;
        scheduleSave();
      }
      const guideBtn = scope.querySelector('#ia-guide-btn');
      if (guideBtn) guideBtn.addEventListener('click', () => {
        const cc = cfg();
        const mob = bridge.isAndroid();
        openModalDialog({
          title: '头部互动玩法说明',
          bodyHtml: `<ul class="help-list" style="margin:0">
          <li><b>戳头</b>：轻点一下头，他会嫌弃地回你一句；戳身体只回「嗯？」不记仇。</li>
          <li><b>按压</b>：按住头不动约 ${cc.pressDur} 秒，他会抗议头要扁了。${mob
            ? '手机上按住头是按压互动，按住身体约 0.8 秒打开设置面板，两者不冲突。'
            : '桌面按住头不展开圆环菜单，按住身体约 0.35 秒呼出圆环（需先开启圆环）。'}</li>
          <li><b>摸头</b>：在头上小幅来回蹭${mob ? '' : '（不用按下，鼠标在头上往复划过也算）'}，他会害羞冒爱心，还能消掉连戳攒的怒气，哭的时候摸摸能提前哄好。</li>
          <li><b>连戳升级</b>：2.5 秒内连戳到 ${cc.warnAt} 次先警告，到 ${cc.cryAt} 次就哭约 4 秒；间隔太久怒气清零重计。</li>
          <li><b>头部识别</b>：按当前动作的眼睛位置认头，侧卧、抱腿、被拎起、翻滚时头在哪戳哪都算，不用非得戳画面上方。</li>
          <li><b>不打扰</b>：提醒举牌、打字、听歌、拖拽抛飞、贴边偷看、隐藏时互动自动让路；额外的大壮不响应戳头互动，只有本体跟你玩。</li>
          ${mob ? '' : '<li><b>截图互动</b>：按下截图快捷键或「立即截图」，他会切到截图动作，编辑期间保持，保存/复制/钉图/取消关窗后保持一会儿再切回并说话；动作、台词、保持时长都在本页改，未绑动作则只说话不切。</li><li><b>双击 Ctrl 找我</b>：找不到他时连按两次 Ctrl（左右都算、间隔可在阈值区调），他会说「我在这儿」并切到找我动作（默认张望，可在本页改动作/台词）；只听 Ctrl 本身，不记录其他按键，Ctrl+字母组合不触发。</li><li><b>电源互动</b>：插上电源切动作说话；电量跌破阈值且没接电源提醒一次，充电回升后重置；拔电源提醒默认关，可在本页开关打开。无电池台式机不触发。</li>'}
          <li><b>多只大壮</b>：同屏多只时，右键或按住身体呼出圆环点任意一只都可以，菜单作用于全局设置；各只的动作与皮肤尽量不重复。</li>
          <li><b>喂食喷洒</b>：默认关，在本页开关打开。每隔设定分钟他向四周喷出小零食，在时限内逐个按住拖到他身上喂完，他会夸你；超时没喂完也会说话。台词、动作、间隔、个数、时限都在本页改，物件图可导入 zip 按文件名替换。拖宠、提醒、打字、截图时不喷，忙完补喷。</li>
          <li><b>互动统计</b>：今日陪伴、敲键与摸头次数在本页顶部查看。</li>
          <li><b>特效触发</b>：角色助手「特效」页每个特效可选常开一直显示，或摸头/戳头/连戳警告/哭/点击/落地/拖拽/提醒/犯困/听歌/打字/截图/接通电源/拔掉电源/电量低/双击Ctrl找我时才显示（青筋默认警告时、脸红默认摸头时、雪花默认常开）。本页开关管全局启用，关掉后对应特效不播、打开恢复，选区触发配置不丢。默认流泪只在勾选「连戳哭泣」的动作上、于角色助手「特效」页以「泪珠」选区出现（触发=哭时），可改位置/触发/关掉，其他动作没有；为连戳警告或哭配了自定义特效后，默认流泪不再叠加。</li>
        </ul>`,
          footHtml: '<button type="button" class="btn primary" id="ia-guide-ok" autofocus>知道了</button>',
          onMount(dlg) {
            const ok = dlg.querySelector('#ia-guide-ok');
            if (ok) ok.addEventListener('click', () => dlg.close('ok'));
          }
        });
      });
      const seg = scope.querySelector('#inst-seg');
      if (seg) {
        seg.querySelectorAll('button').forEach(btn => {
          btn.addEventListener('click', () => {
            const n = Math.max(1, Number(btn.dataset.n) || 1);
            PS.cfg.pet.instances = Math.max(0, Math.min(5, n - 1));
            seg.querySelectorAll('button').forEach(b => {
              b.classList.toggle('active', b === btn);
              b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
            });
            const crow = scope.querySelector('#inst-collide-row');
            if (crow) {
              const single = PS.cfg.pet.instances <= 0;
              crow.classList.toggle('ia-disabled', single);
              const csw = crow.querySelector('.switch');
              if (csw) {
                csw.disabled = single;
                if (single) csw.setAttribute('aria-disabled', 'true');
                else csw.removeAttribute('aria-disabled');
              }
            }
            save();
          });
        });
      }
      scope.querySelectorAll('.switch').forEach(el => {
        if (!el.getAttribute('aria-label')) {
          const row = el.closest('.row');
          const label = row && row.querySelector('.label');
          if (label) el.setAttribute('aria-label', label.textContent.trim());
        }
        el.addEventListener('click', () => {
          const tag = el.dataset.tag || '';
          const val = !el.classList.contains('on');
          if (tag === 'zzz' || tag === 'peek_folder' || tag === 'inst_collide' || tag === 'snap_edge') {
            el.classList.toggle('on', val);
            el.setAttribute('aria-checked', val ? 'true' : 'false');
            PS.cfg.pet[tag] = val ? 1 : 0;
            // 碰撞开关要实时弹开/停止，不走 350ms 防抖
            if (tag === 'inst_collide') saveNow(); else scheduleSave();
            return;
          }
          if (!tag.startsWith('interact:')) return;
          const key = tag.slice('interact:'.length);
          el.classList.toggle('on', val);
          el.setAttribute('aria-checked', val ? 'true' : 'false');
          cfg()[key] = val ? 1 : 0;
          if (key === 'enabled') {
            // 总开关关闭：下方分项/阈值/台词/动作映射全部禁用置灰（值保留）；
            // 统计/玩法说明与氛围三项（犯困/围观/多只）不受影响
            scope.querySelectorAll('[data-ia-dep]').forEach(depEl => {
              depEl.disabled = !val;
              if (val) depEl.removeAttribute('aria-disabled');
              else depEl.setAttribute('aria-disabled', 'true');
            });
            scope.querySelectorAll('.ia-dep, .ia-dep-row').forEach(sec => {
              sec.classList.toggle('ia-disabled', !val);
            });
          }
          scheduleSave();
        });
      });
      const thInput = scope.querySelector('#typing-hold');
      if (thInput) thInput.addEventListener('change', () => {
        const n = Number(thInput.value);
        // 只防无效值（空/非数/<=0 回默认 3），上限不钳制
        PS.cfg.pet.typing_hold = (Number.isFinite(n) && n > 0) ? n : 3;
        thInput.value = PS.cfg.pet.typing_hold;
        scheduleSave();
      });
      const bindHold = (id, key, dflt, live = false) => {
        const el = scope.querySelector('#' + id);
        if (!el) return;
        // 喂食三项输入即保存（live）：只等 change（失焦）会让改完立刻关面板/喷洒时没落盘，
        // 看起来像时限/间隔没按设定走
        el.addEventListener(live ? 'input' : 'change', () => {
          const n = Number(el.value);
          if (live && !(Number.isFinite(n) && n > 0)) return; // 输入中途空值先不落盘
          PS.cfg.pet[key] = (Number.isFinite(n) && n > 0) ? n : dflt;
          if (!live) el.value = PS.cfg.pet[key];
          scheduleSave();
        });
      };
      bindHold('shot-hold', 'shot_hold', 3);
      bindHold('power-hold', 'power_hold', 4);
      bindHold('lowbatt-pct', 'lowbatt_pct', 20);
      bindHold('findme-gap', 'findme_gap_ms', 400);
      bindHold('feed-interval', 'feed_interval_min', 10, true);
      bindHold('feed-count', 'feed_count', 8, true);
      bindHold('feed-limit', 'feed_limit_sec', 60, true);
      const feedNowBtn = scope.querySelector('#feed-now-btn');
      if (feedNowBtn) feedNowBtn.addEventListener('click', () => {
        if (!cfg().enabled || !cfg().feed) { toast('先开启互动总开关和喂食喷洒'); return; }
        bridge.emit('panel-cmd', { cmd: 'feed-now' }).catch(() => {});
        toast('已手动喷一次（不影响定时）');
      });
      bindFeedItems(scope);
      const spSave = scope.querySelector('#sign-phrases-save');
      const spReset = scope.querySelector('#sign-phrases-reset');
      const spText = scope.querySelector('#sign-phrases-text');
      if (spSave && spText) {
        spSave.addEventListener('click', () => {
          const lines = spText.value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
          PS.cfg.pet.sign_phrases = lines.length ? lines : SIGN_PHRASES.slice();
          spText.value = PS.cfg.pet.sign_phrases.join('\n');
          saveNow().then(() => toast('常驻标牌文案已保存'));
        });
      }
      if (spReset && spText) {
        spReset.addEventListener('click', () => {
          PS.cfg.pet.sign_phrases = SIGN_PHRASES.slice();
          spText.value = PS.cfg.pet.sign_phrases.join('\n');
          saveNow().then(() => toast('已恢复默认常驻标牌文案'));
        });
      }
      const refreshLineChips = () => {
        for (const cat of INTERACT_LINE_CATS) {
          const chip = scope.querySelector(`[data-line-src="${cat}"]`);
          if (chip) chip.textContent = lineSource(cat);
        }
      };
      const syncThresholdInputs = () => {
        PS.cfg.pet.interact = normalizeInteractConfig(cfg());
        const n = cfg();
        const warn = scope.querySelector('#ia-warn');
        const cry = scope.querySelector('#ia-cry');
        const press = scope.querySelector('#ia-press');
        if (warn) warn.value = String(n.warnAt);
        if (cry) cry.value = String(n.cryAt);
        if (press) press.value = String(n.pressDur);
      };
      const bindNum = (id, apply) => {
        const el = scope.querySelector('#' + id);
        if (!el) return;
        // 输入过程中不回写 el.value（避免输 12 时首字 1 被钳成 2、输 0.5 时 0 被钳成 0.3）；失焦/回车再规范化回写
        el.addEventListener('input', () => {
          const raw = el.value.trim();
          if (!raw) return;
          const v = Number(raw);
          if (!Number.isFinite(v)) return;
          apply(v);
          scheduleSave();
        });
        el.addEventListener('change', () => {
          const raw = el.value.trim();
          const v = Number(raw);
          if (raw && Number.isFinite(v)) apply(v);
          syncThresholdInputs();
          scheduleSave();
        });
      };
      bindNum('ia-warn', v => { cfg().warnAt = v; });
      bindNum('ia-cry', v => { cfg().cryAt = v; });
      bindNum('ia-press', v => { cfg().pressDur = v; });

      const saveBtn = scope.querySelector('#ia-lines-save');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const prevEff = effectiveInteractLines(cfg().lines, PS.activeChar && PS.activeChar.interactLines);
          const nextLines = { ...cfg().lines };
          for (const cat of INTERACT_LINE_CATS) {
            const ta = scope.querySelector('#ia-lines-' + cat);
            if (!ta) continue; // 安卓隐藏的桌面台词类不参与保存，不清掉桌面设定
            const normalized = normalizeLineList(ta.value);
            if (ta) ta.value = normalized.join('\n');
            const prevNorm = prevEff[cat] || [];
            const changed = normalized.length !== prevNorm.length
              || normalized.some((line, i) => line !== prevNorm[i]);
            // 只将真正改动过的分类写入用户覆盖，未改分类继续跟随角色包/全局默认
            if (changed) nextLines[cat] = normalized;
          }
          cfg().lines = nextLines;
          refreshLineChips();
          saveBtn.disabled = true;
          saveNow().then(() => toast('互动台词已保存，立即生效')).finally(() => { saveBtn.disabled = false; });
        });
      }
      const resetBtn = scope.querySelector('#ia-lines-reset');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          cfg().lines = {};
          const eff = effectiveInteractLines({}, PS.activeChar && PS.activeChar.interactLines);
          for (const cat of INTERACT_LINE_CATS) {
            const ta = scope.querySelector('#ia-lines-' + cat);
            if (ta) ta.value = (eff[cat] || []).join('\n');
          }
          refreshLineChips();
          resetBtn.disabled = true;
          saveNow().then(() => toast('已恢复默认台词（角色包自带时用角色的）')).finally(() => { resetBtn.disabled = false; });
        });
      }
      for (const slot of INTERACT_ACTION_SLOTS) {
        const sel = scope.querySelector('#ia-act-' + slot);
        if (!sel) continue;
        sel.addEventListener('change', () => {
          if (sel.value) cfg().actions[slot] = sel.value;
          else delete cfg().actions[slot];
          scheduleSave();
        });
      }
    }
  };
}
