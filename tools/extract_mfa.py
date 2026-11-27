"""Dump FiveNights-55.mfa into JSON + readable event listing for the web port.

Usage:  python tools/extract_mfa.py [GAME_DIR]
GAME_DIR is the folder holding your own Nebula FD output (FiveNights-55.mfa, Images/,
Sounds/, Packed Data/). Defaults to the repo root, or the FNAF1_GAME_DIR environment variable.
Writes only into web/data and web/assets. Never modifies the source files.
"""
import json
import os
import shutil
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mfareader import (Reader, read_transition, read_frame_head, read_events)  # noqa: E402
from eventnames import describe_group  # noqa: E402

ROOT = os.path.dirname(HERE)                       # this repo (output goes here)
GAME = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('FNAF1_GAME_DIR', ROOT))
MFA = os.path.join(GAME, 'FiveNights-55.mfa')
OUT = os.path.join(ROOT, 'web', 'data')
ASSETS = os.path.join(ROOT, 'web', 'assets')


def read_app(data):
    r = Reader(data)
    app = {}
    assert r.ascii(4) == 'MFU2'
    app['mfaBuild'] = r.i32(); app['product'] = r.i32(); app['build'] = r.i32(); r.i32()
    app['name'] = r.autostr(); r.autostr(); r.autostr()
    r.skip(r.i32())
    assert r.ascii(4) == 'ATNF'
    fonts = {}
    for _ in range(r.i32()):
        h = r.u32(); r.skip(12)
        height, width, esc, ori, weight = struct.unpack_from('<5i', data, r.tell()); r.skip(20)
        italic, underline, strike = r.u8(), r.u8(), r.u8(); r.skip(5)
        face = r.wstr(32).split('\0')[0]
        fonts[h] = dict(face=face, height=height, weight=weight, italic=italic, underline=underline)
    app['fonts'] = fonts
    assert r.ascii(4) == 'APMS'
    sounds = {}
    for _ in range(r.i32()):
        h = r.u32(); r.skip(8); size = r.i32(); r.skip(8); nl = r.i32()
        name = r.wstr(nl).rstrip('\0')
        r.skip(size - nl * 2)
        sounds[h] = name
    app['sounds'] = sounds
    assert r.ascii(4) == 'ASUM'
    assert r.i32() == 0

    def agmi():
        assert r.ascii(4) == 'AGMI'
        r.i32(); r.i16(); r.i16(); r.skip(1024)
        out = {}
        for _ in range(r.i32()):
            h = r.i32(); r.skip(8); size = r.i32()
            w, hh = r.i16(), r.i16(); mode, fl = r.u8(), r.u8(); r.skip(2)
            hx, hy, ax, ay = r.i16(), r.i16(), r.i16(), r.i16(); r.color()
            r.skip(size)
            out[h] = dict(w=w, h=hh, hx=hx, hy=hy, ax=ax, ay=ay, flags=fl)
        return out
    agmi()  # icons
    app['images'] = agmi()
    app['name'] = r.autostr(); app['author'] = r.autostr()
    for _ in range(4):
        r.autostr()
    app['windowWidth'] = r.i32(); app['windowHeight'] = r.i32()
    app['borderColor'] = r.color(); app['displayFlags'] = r.u32(); app['graphicFlags'] = r.u32()
    r.autostr(); r.autostr()
    app['initialScore'] = r.u32(); app['initialLives'] = r.u32()
    app['frameRate'] = r.i32()
    r.i32(); r.autostr(); r.i32(); r.autostr(); r.autostr(); r.i32()
    for _ in range(r.i32()):
        r.skip(r.i32())
    for _ in range(r.i32()):
        r.i32(); r.skip(4 * r.i32())
    r.skip(r.u32())
    r.i32(); r.skip(8 * r.i32())
    assert r.i32() == 0 and r.i32() == 0  # no global values / strings
    r.skip(r.i32()); r.i32()
    r.skip(4 * r.i32())
    for _ in range(r.i32()):
        r.autostr(); r.i32()
    exts = {}
    for _ in range(r.i32()):
        h = r.i32(); fn = r.autostr(); nm = r.autostr(); r.u32(); r.autostr(); r.i32()
        exts[h] = nm
    app['extensions'] = exts
    if r.peek_i32() > 900:
        r.i16()
    offs = [r.i32() for _ in range(r.i32())]
    return app, offs


def main():
    if not os.path.isfile(MFA):
        sys.exit(f'Cannot find {MFA}. Usage: python tools/extract_mfa.py [GAME_DIR] (see README.md)')
    data = open(MFA, 'rb').read()
    app, offs = read_app(data)
    frames = []
    for o in offs:
        r = Reader(data, o)
        f = read_frame_head(r, app['extensions'])
        f['events'] = read_events(r)
        for ob in f['objects']:
            ob.pop('_valpos', None)
            ob.pop('chunks', None)
        frames.append(f)

    os.makedirs(OUT, exist_ok=True)
    game = {'app': app, 'frames': frames}
    with open(os.path.join(OUT, 'game.json'), 'w', encoding='utf-8') as fp:
        json.dump(game, fp, separators=(',', ':'))
    with open(os.path.join(OUT, 'game.pretty.json'), 'w', encoding='utf-8') as fp:
        json.dump(game, fp, indent=1)

    # readable listing
    lines = []
    lines.append(f"{app['name']} by {app['author']}  {app['windowWidth']}x{app['windowHeight']} @ {app['frameRate']} fps")
    lines.append('')
    for fi, f in enumerate(frames):
        objs = {o['handle']: o for o in f['objects']}
        lines.append('=' * 100)
        lines.append(f"FRAME {fi}: '{f['name']}'  {f['width']}x{f['height']}  layers={[l['name'] for l in f['layers']]}"
                     f"  fadeIn={f['fadeIn'] and f['fadeIn']['name']} fadeOut={f['fadeOut'] and f['fadeOut']['name']}")
        lines.append('-- objects')
        for o in f['objects']:
            extra = ''
            if o['type'] == 2:
                extra = ' anims=' + ','.join(
                    f"{i}:[{'/'.join(str(len(d['frames'])) + 'f@' + str(d['maxSpeed']) for d in a['dirs'])}]"
                    for i, a in enumerate(o['animations']) if a['dirs'])
            if o.get('values'):
                extra += f" values={o['values']}"
            if o['type'] == 7:
                extra += f" counter={o['value']} [{o['min']}..{o['max']}] disp={o['displayType']}"
            if o['type'] == 3:
                extra += f" text={[p['text'] for p in o['paragraphs']]}"
            lines.append(f"   #{o['handle']:<4} {o['typeName']:<12} '{o['name']}'{extra}")
        lines.append('-- instances')
        for i in f['instances']:
            o = objs.get(i['item'])
            lines.append(f"   {o['name'] if o else i['item']!r:<24} ({i['x']},{i['y']}) layer {i['layer']}")
        lines.append('-- events')
        for gi, g in enumerate(f['events']['groups']):
            lines.extend(describe_group(gi, g, objs))
        lines.append('')
    with open(os.path.join(OUT, 'events.txt'), 'w', encoding='utf-8') as fp:
        fp.write('\n'.join(lines))

    # assets
    for sub in ('Images', 'Sounds'):
        dst = os.path.join(ASSETS, sub.lower())
        os.makedirs(dst, exist_ok=True)
        for fn in os.listdir(os.path.join(GAME, sub)):
            s = os.path.join(GAME, sub, fn)
            d = os.path.join(dst, fn)
            if not os.path.exists(d) or os.path.getsize(d) != os.path.getsize(s):
                shutil.copyfile(s, d)
    print('frames:', [f['name'] for f in frames])
    print('events per frame:', [len(f['events']['groups']) for f in frames])


if __name__ == '__main__':
    main()
