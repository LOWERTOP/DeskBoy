// 暂存条目 DOM 共享绑定（stash32）：抽屉（stash.js）与管理页
// （panel/page_stash.js）曾各写一份拖出/多选点击，逐字重复。
// 条目 HTML 两处类名/操作钮不同（抽屉图标钮、管理页文字钮），不强行合并。
import {
  stashDragPayload, dragOutSuppressUntil, isDragOutClickSuppressed, applyStashSelect,
} from './stash_logic.js';

/** 拖出状态：cleanup 为进行中拖拽的清理函数，suppressUntil 为拖出后误复制抑制过期时刻。 */
export function createStashDragState() {
  return { cleanup: null, suppressUntil: 0 };
}

/**
 * 给条目元素绑拖出（stash9/10）：按下移动超 6px 起 OLE 多文件拖出，
 * 原生 img 拖拽/文本选中关掉防抢。getVisibleItems/getSelected 在真正
 * 起拖时求值（与原两处一致）；dragOut(ids) 返回是否真拖出。
 */
export function bindStashDragOut(el, state, { getVisibleItems, getSelected, dragId, dragOut, toast }) {
  el.addEventListener('mousedown', e => {
    if (e.button !== 0 || e.target.closest('[data-op]')) return;
    e.preventDefault();
    if (state.cleanup) state.cleanup();
    const startX = e.clientX, startY = e.clientY;
    let started = false;
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      if (state.cleanup === cleanup) state.cleanup = null;
    };
    const onMove = async ev => {
      if (started || Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      started = true;
      const payload = stashDragPayload(getVisibleItems(), getSelected(), dragId);
      try {
        const dropped = await dragOut(payload.ids);
        if (dropped) toast(`已拖出 ${payload.ids.length} 条`);
      } catch (err) { toast(String(err)); }
      finally {
        cleanup();
        state.suppressUntil = dragOutSuppressUntil(Date.now());
      }
    };
    state.cleanup = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  });
  el.addEventListener('dragstart', e => e.preventDefault());
}

/** 拖出刚结束的 click 是否应抑制（防误复制）。 */
export function stashDragClickSuppressed(state) {
  return isDragOutClickSuppressed(state.suppressUntil, Date.now());
}

/**
 * Ctrl/Shift 多选点击：命中返回新 picked，未命中（普通点击/点操作钮）
 * 返回 null 交调用方走复制/操作。ids 为当前可见顺序，index 为行下标。
 */
export function stashSelectClick(e, picked, ids, index) {
  if (!(e.ctrlKey || e.metaKey || e.shiftKey) || e.target.closest('[data-op]')) return null;
  return applyStashSelect(picked, ids, index,
    { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
}
