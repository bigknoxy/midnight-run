#!/usr/bin/env python3
"""Assemble the single-file index.html from src/ (zero dependencies)."""
import pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'src'


def build():
    template = (SRC / 'template.html').read_text(encoding='utf-8')
    css = (SRC / 'style.css').read_text(encoding='utf-8')
    js = ''.join(p.read_text(encoding='utf-8') for p in sorted((SRC / 'js').glob('*.js')))
    return template.replace('{{STYLE}}', css).replace('{{SCRIPT}}', js)


def main():
    out = build()
    target = ROOT / 'index.html'
    if '--check' in sys.argv:
        current = target.read_text(encoding='utf-8')
        if current != out:
            print('index.html is out of date with src/ - run python3 tools/build.py')
            sys.exit(1)
        print('build check OK (index.html matches src/)')
        return
    target.write_text(out, encoding='utf-8')
    print(f'built index.html ({len(out):,} bytes)')


if __name__ == '__main__':
    main()
