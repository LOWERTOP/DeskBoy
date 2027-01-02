// 密码本抽屉 UI：账号/密码按钮横排不换行、常显，掩码行省略不挤压。
import { harness } from './test_harness.mjs';
const { ok, read, count } = harness();
const css = read('src/css/stash.css');
const js = read('src/js/stash.js');
ok(/\.ops button \{[^}]*white-space: nowrap/.test(css), 'ops 按钮 nowrap 不竖排');
ok(/\.ops button \{[^}]*min-width: 24px/.test(css) && !/\.ops button \{[^}]*[;{] width: 24px/.test(css), 'ops 按钮 min-width 自适应文字宽');
ok(css.includes('.item.vault .ops { display: flex; }'), '密码本按钮常显');
ok(/\.item \.meta \{[^}]*text-overflow: ellipsis/.test(css), '掩码行省略不挤压按钮');
ok(js.includes('class="item vault" data-vid='), '密码条目带 vault 类');
ok(read('android/app/src/main/assets/pet/css/stash.css') === css, '安卓镜像 stash.css 一致');
ok(read('android/app/src/main/assets/pet/js/stash.js') === js, '安卓镜像 stash.js 一致');
console.log(`test_vault_ui ok (${count()} assertions)`);
