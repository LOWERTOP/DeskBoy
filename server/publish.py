# -*- coding: utf-8 -*-
"""生成自建更新服务器的 latest.json

用法：
  python server/publish.py --version 2.0.1 --notes "修复..." --dir server/dist \
      --base-url https://example.com/dazhuang

清单格式：
{
  "version": "2.0.1",
  "notes": "...",
  "pub_date": "2026-12-12T10:00:00Z",
  "platforms": {
    "windows-x86_64": {"url": ".../DaZhuang-Setup.exe", "sha256": "...", "size": 123},
    "darwin-aarch64": {"url": ".../DaZhuang.dmg", "sha256": "...", "size": 123},
    "android": {"url": ".../DaZhuang.apk", "sha256": "...", "size": 123}
  }
}
"""
import argparse
import datetime
import hashlib
import json
import os

TARGETS = [
    ('windows-x86_64', ['DaZhuang-Setup.exe', 'DaZhuang.exe']),
    ('windows-aarch64', ['DaZhuang-Setup-arm64.exe']),
    ('darwin-aarch64', ['DaZhuang-aarch64.dmg', 'DaZhuang.dmg']),
    ('darwin-x86_64', ['DaZhuang-x64.dmg']),
    ('android', ['DaZhuang.apk']),
]


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--notes', default='')
    ap.add_argument('--dir', default='server/dist')
    ap.add_argument('--base-url', default='')
    ap.add_argument('--out', default=None)
    args = ap.parse_args()

    dist = os.path.abspath(args.dir)
    out_path = args.out or os.path.join(dist, 'latest.json')
    platforms = {}
    for key, names in TARGETS:
        for name in names:
            p = os.path.join(dist, name)
            if not os.path.isfile(p):
                continue
            url = name
            if args.base_url:
                url = args.base_url.rstrip('/') + '/' + name
            platforms[key] = {'url': url, 'sha256': sha256(p),
                              'size': os.path.getsize(p)}
            print('  %-18s -> %s' % (key, name))
            break

    if not platforms:
        raise SystemExit('目录里没有找到可发布的安装包：%s' % dist)

    doc = {
        'version': args.version,
        'notes': args.notes,
        'pub_date': datetime.datetime.now(datetime.timezone.utc)
        .strftime('%Y-%m-%dT%H:%M:%SZ'),
        'platforms': platforms,
    }
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    print('已生成：', out_path)


if __name__ == '__main__':
    main()
