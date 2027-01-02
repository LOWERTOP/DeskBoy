"""Regenerate packaged blink patches and motion sheets with Playwright Chromium.
Run from the repository root with Python 3, playwright, Pillow and Chromium installed.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
from urllib.parse import unquote, urlparse
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
MIRROR = ROOT / 'android/app/src/main/assets/pet'


def route_local(route):
    path = unquote(urlparse(route.request.url).path)
    if path == '/':
        route.fulfill(content_type='text/html', body='<!DOCTYPE html><meta charset=utf-8>')
        return
    base = ROOT if path.startswith(('/skins/', '/scripts/')) else ROOT / 'src'
    source = (base / path.lstrip('/')).resolve()
    if not source.is_relative_to(base) or not source.is_file():
        route.fulfill(status=404, body='missing')
        return
    route.fulfill(path=source, **({'content_type':'text/javascript'} if source.suffix in {'.js','.mjs'} else {}))


def generate(browser, pack, variant, density, target):
    output = target / variant['dir']
    output.mkdir(parents=True, exist_ok=True)

    def save_sheet(name, encoded):
        blob = base64.b64decode(encoded)
        if name == 'motion':
            # Convert motion sheets to high-quality WebP (fallback to lossless if smaller).
            buf_q = io.BytesIO()
            buf_l = io.BytesIO()
            with Image.open(io.BytesIO(blob)) as img:
                img.save(buf_q, format='WEBP', quality=90, method=4)
                img.save(buf_l, format='WEBP', lossless=True, method=4)
            blob = buf_q.getvalue() if buf_q.tell() < buf_l.tell() else buf_l.getvalue()
            name = 'motion_' + hashlib.sha256(blob).hexdigest()[:20] + '.webp'
        elif name.startswith('factory_blink_patch_') and name.endswith('.webp'):
            # Lossless WebP keeps pixel-identical eye seams while saving ~45% over PNG.
            buffer = io.BytesIO()
            with Image.open(io.BytesIO(blob)) as img:
                img.save(buffer, format='WEBP', lossless=True, method=4)
            blob = buffer.getvalue()
        assert re.fullmatch(r'(?:factory_blink_patch_\w+\.webp|motion_[0-9a-f]+\.webp)', name)
        (output / name).write_bytes(blob)
        return name

    page = browser.new_page()
    try:
        page.route('**/*', route_local)
        page.expose_function('saveSheet',save_sheet)
        page.goto('http://127.0.0.1:4173/')
        return page.evaluate("""async opts => (await import('/scripts/bake_factory.mjs')).generate(opts)""",
                             dict(vid=variant['id'], pack=pack, density=density))
    finally:
        page.close()


def run_variant(job):
    pack, variant, directory = job
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'), headless=True)
        try:
            results = []
            for scale in (1, 2):
                target = directory / pack
                result = generate(browser, pack, variant, scale, target)
                print(pack, variant['id'], scale, len(result['blinks']), len(result['actions']), flush=True)
                results.append(result)
            return results
        finally:
            browser.close()


def write_pack(pack, manifest, results, directory):
    root = ROOT / pack
    for variant, sets in zip(manifest['variants'], results):
        vid = variant['id']
        for a in manifest['actions']:
            blink = sets[0]['blinks'].get(a['id'])
            sheets = [dict(entry, width=s['width'], height=s['height'])
                      for s in sets for entry in s['actions'].get(a['id'], [])]
            ov = a.get('skinOverrides', {}).get(vid, {})
            if isinstance(ov.get('blink'),dict):
                ov['blink'].pop('bakedPatches',None)
            ov.pop('motionSheets',None)
            if blink or sheets:
                ov = a.setdefault('skinOverrides',{}).setdefault(vid,{})
                if blink:
                    ov.setdefault('blink',{})['bakedPatches'] = blink
                if sheets:
                    ov['motionSheets'] = sheets
        src = directory / pack / variant['dir']
        dst = root / variant['dir']
        for path in src.iterdir():
            shutil.copyfile(path,dst/path.name)
        for path in dst.iterdir():
            if re.fullmatch(r'(factory_blink_patch_\w+\.webp|motion_[0-9a-f]{20}\.webp)', path.name) and not (src/path.name).exists():
                path.unlink()

    def write(path, data):
        path.write_bytes((data+'\n').encode())
    write(root/'character.json',json.dumps(manifest,ensure_ascii=False,indent=2))
    if pack == 'src/assets':
        js = ROOT/'src/js/character.js'
        overrides = ',\n'.join('  '+a['id']+': '+json.dumps(a['skinOverrides'],ensure_ascii=False,separators=(',',':'))
                              for a in manifest['actions'] if a.get('skinOverrides'))
        source, n = re.subn(r'const BUILTIN_SKIN_OVERRIDES = \{.*?\n\};',
                            lambda _: 'const BUILTIN_SKIN_OVERRIDES = {\n'+overrides+'\n};',
                            js.read_text(encoding='utf-8'),flags=re.S)
        assert n == 1
        js.write_bytes(source.encode())
        shutil.copyfile(js,MIRROR/'js/character.js')
        shutil.copyfile(root/'character.json',MIRROR/'assets/character.json')
        for variant in manifest['variants']:
            dst = MIRROR/'assets'/variant['dir']
            src = root/variant['dir']
            for pattern in ('factory_blink_patch_*.webp','motion_*.webp'):
                for f in src.glob(pattern):
                    shutil.copyfile(f,dst/f.name)
                for f in dst.glob(pattern):
                    if not (src/f.name).exists() and re.fullmatch(r'(factory_blink_patch_\w+\.webp|motion_[0-9a-f]{20}\.webp)', f.name):
                        f.unlink()


if __name__ == '__main__':
    from concurrent.futures import ProcessPoolExecutor
    from tempfile import TemporaryDirectory
    with TemporaryDirectory() as tmp, ProcessPoolExecutor(max_workers=2) as pool:
        for pack in ('src/assets','skins/party'):
            manifest = json.loads((ROOT/pack/'character.json').read_text(encoding='utf-8'))
            results = list(pool.map(run_variant,[(pack, v, Path(tmp)) for v in manifest['variants']]))
            if pack == 'src/assets':
                for profile in results:
                    if len(profile[0]['blinks']) != 15 or not all(s['actions'] for s in profile):
                        raise RuntimeError('Incomplete built-in assets')
            write_pack(pack,manifest,results,Path(tmp))
