#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""bridge/dslr-bridge.zip 다시 만들기
   - 포토부스 화면(index.html, app.js, style.css, qrcode.js)을 bridge/app/ 에 복사
   - bridge.py + run_bridge.bat + app/ 를 zip 으로 묶음
   사용: python3 tools/build-bridge-bundle.py
"""
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BR = os.path.join(ROOT, 'bridge')
APP = os.path.join(BR, 'app')
FILES = ['index.html', 'app.js', 'style.css', 'qrcode.js']

os.makedirs(APP, exist_ok=True)
for f in FILES:
    src = os.path.join(ROOT, f)
    dst = os.path.join(APP, f)
    shutil.copyfile(src, dst)
    print('copied %-12s %7d bytes' % (f, os.path.getsize(dst)))

zp = os.path.join(BR, 'dslr-bridge.zip')
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(os.path.join(BR, 'bridge.py'), 'bridge.py')
    z.write(os.path.join(BR, 'run_bridge.bat'), 'run_bridge.bat')
    for f in FILES:
        z.write(os.path.join(APP, f), 'app/' + f)
print('zip: %s (%d bytes)' % (zp, os.path.getsize(zp)))
