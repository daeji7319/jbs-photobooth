#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fonts/*.woff2 → style.css 앞머리 @font-face 블록 (base64 인라인)

  · 현장 키오스크가 인터넷/CDN 상태와 상관없이 늘 같은 서체로 찍히게 한다
  · 브릿지가 내보내는 화면(bridge/app/style.css)도 같은 파일이라 그대로 따라간다
  사용: python3 tools/embed-fonts.py
"""
import base64
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = os.path.join(ROOT, 'fonts')
CSS = os.path.join(ROOT, 'style.css')

BEGIN = '/* @fonts:begin — python3 tools/embed-fonts.py 가 다시 만든다 */'
END = '/* @fonts:end */'

# (파일, 패밀리, weight, style)
FACES = [
    ('pb-serif.woff2', 'PB Serif', '400', 'normal'),
    ('pb-serif-bold.woff2', 'PB Serif', '700', 'normal'),
    ('pb-sans.woff2', 'PB Sans', '100 900', 'normal'),
]


def block():
    out = [BEGIN,
           '/* 고운바탕(Gowun Batang) · 프리텐다드(Pretendard) 부분집합 — SIL OFL 1.1, 자가 호스팅 */']
    for fname, family, weight, style in FACES:
        path = os.path.join(FONTS, fname)
        with open(path, 'rb') as f:
            b64 = base64.b64encode(f.read()).decode('ascii')
        out.append('@font-face{font-family:"%s";font-style:%s;font-weight:%s;font-display:block;'
                   'src:url(data:font/woff2;base64,%s) format("woff2")}'
                   % (family, style, weight, b64))
        print('%-22s %-9s %-8s %6d bytes → %6d 자' % (fname, family, weight, os.path.getsize(path), len(b64)))
    out.append(END)
    return '\n'.join(out)


def main():
    with open(CSS, encoding='utf-8') as f:
        css = f.read()
    new = block()
    if BEGIN in css and END in css:
        head, rest = css.split(BEGIN, 1)
        _, tail = rest.split(END, 1)
        css = head + new + tail
    else:
        css = new + '\n' + css
    with open(CSS, 'w', encoding='utf-8') as f:
        f.write(css)
    print('style.css %d bytes' % os.path.getsize(CSS))


if __name__ == '__main__':
    main()
