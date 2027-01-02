#!/usr/bin/env python3
"""Re-encode packaged blink patches (PNG -> lossless WebP) and motion sheets
(lossless WebP -> quality=90 WebP, keeping lossless if smaller), then sync
character.json, src/js/character.js (BUILTIN_SKIN_OVERRIDES), and Android mirror.
"""
import hashlib
import io
import json
import re
import shutil
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MIRROR = ROOT / 'android/app/src/main/assets/pet'


def reencode_pack(pack_rel: str) -> None:
    pack = ROOT / pack_rel
    manifest_path = pack / 'character.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    vdir_map = {v['id']: v['dir'] for v in manifest['variants']}

    blink_old = blink_new = motion_old = motion_new = 0
    blink_cnt = motion_cnt = 0
    motion_rename = {}
    blink_rename = {}

    for action in manifest['actions']:
        for vid, ov in (action.get('skinOverrides') or {}).items():
            vdir = vdir_map[vid]
            base = pack / vdir

            for patch in (ov.get('blink') or {}).get('bakedPatches') or []:
                if not patch:
                    continue
                for g in (patch.get('groups') or [patch]):
                    old_name = g.get('file', '')
                    if old_name.startswith('factory_blink_patch_') and old_name.endswith('.png'):
                        key = (vdir, old_name)
                        if key not in blink_rename:
                            old_p = base / old_name
                            new_name = old_name[:-4] + '.webp'
                            new_p = base / new_name
                            old_b = old_p.read_bytes()
                            buf = io.BytesIO()
                            with Image.open(io.BytesIO(old_b)) as im:
                                im.save(buf, format='WEBP', lossless=True, method=4)
                            new_b = buf.getvalue()
                            new_p.write_bytes(new_b)
                            old_p.unlink()
                            blink_old += len(old_b)
                            blink_new += len(new_b)
                            blink_cnt += 1
                            blink_rename[key] = new_name
                        g['file'] = blink_rename[key]

            for s in ov.get('motionSheets') or []:
                old_name = s.get('file', '')
                if re.fullmatch(r'motion_[0-9a-f]{20}\.webp', old_name):
                    key = (vdir, old_name)
                    if key not in motion_rename:
                        old_p = base / old_name
                        old_b = old_p.read_bytes()
                        buf = io.BytesIO()
                        with Image.open(io.BytesIO(old_b)) as im:
                            im.save(buf, format='WEBP', quality=90, method=4)
                        new_b = buf.getvalue()
                        if len(new_b) >= len(old_b):
                            new_b = old_b
                        new_hash = hashlib.sha256(new_b).hexdigest()[:20]
                        new_name = f'motion_{new_hash}.webp'
                        new_p = base / new_name
                        new_p.write_bytes(new_b)
                        if new_p != old_p and old_p.exists():
                            old_p.unlink()
                        motion_old += len(old_b)
                        motion_new += len(new_b)
                        motion_cnt += 1
                        motion_rename[key] = new_name
                    s['file'] = motion_rename[key]

    manifest_path.write_bytes(
        (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    )

    if pack_rel == 'src/assets':
        js_path = ROOT / 'src/js/character.js'
        overrides = ',\n'.join(
            '  ' + a['id'] + ': ' + json.dumps(a['skinOverrides'], ensure_ascii=False, separators=(',', ':'))
            for a in manifest['actions'] if a.get('skinOverrides')
        )
        src_text, n = re.subn(
            r'const BUILTIN_SKIN_OVERRIDES = \{.*?\n\};',
            lambda _: 'const BUILTIN_SKIN_OVERRIDES = {\n' + overrides + '\n};',
            js_path.read_text(encoding='utf-8'),
            flags=re.S,
        )
        assert n == 1, f'Expected 1 BUILTIN_SKIN_OVERRIDES replacement, got {n}'
        js_path.write_bytes(src_text.encode('utf-8'))

        shutil.copyfile(js_path, MIRROR / 'js/character.js')
        shutil.copyfile(manifest_path, MIRROR / 'assets/character.json')
        for v in manifest['variants']:
            src_d = pack / v['dir']
            dst_d = MIRROR / 'assets' / v['dir']
            for p in list(dst_d.glob('factory_blink_patch_*')) + list(dst_d.glob('motion_*.webp')):
                p.unlink()
            for p in list(src_d.glob('factory_blink_patch_*.webp')) + list(src_d.glob('motion_*.webp')):
                shutil.copyfile(p, dst_d / p.name)

    print(
        f'{pack_rel}: blink({blink_cnt}) {blink_old/1024:.1f}KB -> {blink_new/1024:.1f}KB | '
        f'motion({motion_cnt}) {motion_old/1024/1024:.2f}MB -> {motion_new/1024/1024:.2f}MB'
    )


if __name__ == '__main__':
    reencode_pack('src/assets')
    reencode_pack('skins/party')
