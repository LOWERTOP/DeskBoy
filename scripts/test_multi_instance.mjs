// 3.3.1 不同文件夹多开：同文件夹单实例、不同文件夹各开、配置隔离
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const inst = read('../src-tauri/src/instance.rs');
const lib = read('../src-tauri/src/lib.rs');
const config = read('../src-tauri/src/config.rs');
const cargo = read('../src-tauri/Cargo.toml');
const conf = JSON.parse(read('../src-tauri/tauri.conf.json'));
const hooks = read('../src-tauri/windows/hooks.nsh');
const main = read('../src/js/pet/main.js');
const updater = read('../src-tauri/src/updater.rs');

// 1 旧全局单实例锁彻底删除，不与新路径并存
ok(!cargo.includes('single-instance') && !lib.includes('single_instance'), '旧 tauri-plugin-single-instance 依赖与注册已删');
ok(lib.includes('instance::acquire(startup_summon.clone(), on_instance_message)'), 'run() 先抢文件夹锁再初始化');

// 2 实例标识按规范化 exe 目录哈希：同文件夹同标识、不同文件夹不同
ok(inst.includes('canonicalize') && inst.includes('to_lowercase()') && inst.includes('Sha256'), '目录规范化+哈希标识');
ok(inst.includes(String.raw`Local\DaZhuang-inst-{}`) && inst.includes(String.raw`\\.\pipe\DaZhuang-inst-{}`), '互斥体/命名管道按文件夹哈希命名');
ok(inst.includes('send_to_existing') && inst.includes('serve_pipe'), '同文件夹第二实例发消息后退出、主实例监听');
ok(lib.includes('v.get("key")') && lib.includes('instance::key()'), 'summon 带实例标识只叫对应实例');
ok(lib.includes('dispatch_instance_message') && lib.includes('"cmd": "recall"'), '同文件夹重复双击只唤起已有实例');

// 3 WebView2 数据目录按实例分开：全部窗口（含代码创建的主宠）都带
const builders = (lib.match(/WebviewWindowBuilder::new\(/g) || []).length;
const dataDirs = (lib.match(/\.data_directory\(instance::webview_data_dir\(\)\)/g) || []).length;
ok(builders === dataDirs && builders >= 9, `全部 ${builders} 个窗口 data_directory 按实例`);
ok(conf.app.windows.length === 0 && lib.includes('"pet.html"'), '主宠窗改代码创建以给动态数据目录');
ok(inst.includes('webview2-data') && inst.includes('fallback_root()'), 'WebView2 目录随文件夹、不可写落回退根');

// 4 不可写回退 APPDATA 按文件夹哈希分子目录，旧共用配置迁移一份
ok(inst.includes('.join("instances")') && inst.includes('.join(key())'), '回退目录按哈希分子目录');
ok(config.includes('crate::instance::fallback_root()') && config.includes('std::fs::copy(&legacy, &path)'), 'config 回退走实例目录且迁移旧配置');
ok(!config.includes('join("DaZhuang").join("pet.ini")'), '旧共用回退路径已删');

// 5 全局资源冲突口径：快捷键让位提示、托盘带文件夹名、自启/召唤只主实例自动注册
ok(main.includes('本实例自动让位') && main.includes('hotkeyFails'), '第二实例快捷键注册失败友好提示不崩');
ok(lib.includes('大壮桌宠（{}）') && lib.includes('instance::folder_name()'), '托盘 tooltip 带文件夹名');
ok((lib.match(/instance::is_primary\(\)/g) || []).length >= 2, '开机自启/召唤菜单只全局主实例自动注册');
ok(inst.includes('DaZhuang-primary'), '全局主实例标记互斥体');
ok((updater.match(/crate::instance::update_temp_dir\(\)/g) || []).length === 3
  && lib.includes('instance::update_temp_dir()'), '更新临时目录按实例分开不互踩');
ok(!hooks.includes('taskkill /F') && !hooks.includes('Stop-Process') && !hooks.includes('StartsWith') && hooks.includes('DAZHUANG_INSTALL_DIR') && hooks.includes('$INSTDIR') && hooks.includes('$$paths -contains $$_.ExecutablePath'), '安装器通过环境变量传路径，仅检查精确大壮路径，不强制结束进程');

// 6 安卓镜像一致（安卓无多开概念，前端改动同步即可）
ok(read('../src/js/pet/main.js') === read('../android/app/src/main/assets/pet/js/pet/main.js'), '安卓镜像 main.js 一致');

ok(lib.includes('env!("CARGO_PKG_VERSION")') && !lib.includes('-Dev'), '版本号纯显示不加 dev 后缀');
console.log(`test_multi_instance ok (${n})`);
