"""Minimal Clickteam Fusion 2.5 MFA reader (read-only).

Format layout follows the structure used by open-source MFA tools (CTFAK / Anaconda).
Only what is needed to dump frames, objects and events is decoded; unknown blobs are
kept as hex so nothing is silently lost.
"""
import struct


class Reader:
    def __init__(self, data, pos=0):
        self.d = data
        self.p = pos

    def tell(self):
        return self.p

    def seek(self, p):
        self.p = p

    def skip(self, n):
        self.p += n

    def bytes(self, n):
        b = self.d[self.p:self.p + n]
        if len(b) != n:
            raise EOFError(f"read past end at {self.p}")
        self.p += n
        return b

    def _u(self, fmt, n):
        v = struct.unpack_from(fmt, self.d, self.p)[0]
        self.p += n
        return v

    def i8(self): return self._u('<b', 1)
    def u8(self): return self._u('<B', 1)
    def i16(self): return self._u('<h', 2)
    def u16(self): return self._u('<H', 2)
    def i32(self): return self._u('<i', 4)
    def u32(self): return self._u('<I', 4)
    def f32(self): return self._u('<f', 4)
    def f64(self): return self._u('<d', 8)

    def peek_i32(self):
        return struct.unpack_from('<i', self.d, self.p)[0]

    def ascii(self, n):
        return self.bytes(n).decode('latin-1')

    def color(self):
        r, g, b, a = self.bytes(4)
        return [r, g, b]

    def autostr(self):
        """Fusion MFA string: int16 len, byte pad, byte flag (0x80 = UTF-16)."""
        n = self.u16()
        self.skip(1)
        flag = self.u8()
        if flag & 0x80:
            return self.bytes(n * 2).decode('utf-16-le', 'replace')
        return self.bytes(n).decode('latin-1')

    def wstr(self, n):
        return self.bytes(n * 2).decode('utf-16-le', 'replace')

    def cwstr(self):
        """zero-terminated UTF-16 string"""
        out = []
        while True:
            c = self.u16()
            if c == 0:
                break
            out.append(chr(c))
        return ''.join(out)

    def castr(self):
        out = bytearray()
        while True:
            c = self.u8()
            if c == 0:
                break
            out.append(c)
        return out.decode('latin-1')


def read_chunklist(r):
    chunks = []
    while True:
        cid = r.u8()
        if cid == 0:
            break
        n = r.i32()
        chunks.append({'id': cid, 'hex': r.bytes(n).hex()})
    return chunks


def read_transition(r):
    return dict(module=r.autostr(), name=r.autostr(), id=r.ascii(4), tid=r.ascii(4),
                duration=r.i32(), flags=r.i32(), color=r.color(), param=r.bytes(r.i32()).hex())


def read_valuelist(r):
    n = r.i32()
    out = []
    for _ in range(n):
        out.append(r.i32())
    return out


def read_common(r, o):
    o['objectFlags'] = r.i32()
    o['newObjectFlags'] = r.i32()
    o['bgColor'] = r.color()
    q = [r.i16() for _ in range(9)]
    o['qualifiers'] = [x for x in q if x != -1]
    o['_valpos'] = r.tell()
    o['values'] = read_values(r)
    o['strings'] = read_strings(r)
    movs = []
    n = r.i32()
    for _ in range(n):
        m = {'name': r.autostr(), 'extension': r.autostr(), 'id': r.i32()}
        size = r.i32()
        end = r.tell() + size
        if not m['extension']:
            m['player'] = r.i16(); m['type'] = r.i16(); m['movingAtStart'] = r.u8()
            r.skip(3); m['dirAtStart'] = r.i32()
        r.seek(end)
        movs.append(m)
    o['movements'] = movs
    nb = r.i32()
    o['behaviours'] = [(r.autostr(), r.bytes(r.i32()).hex()) for _ in range(nb)]
    o['fadeIn'] = read_transition(r) if r.u8() else None
    o['fadeOut'] = read_transition(r) if r.u8() else None


def read_values(r):
    n = r.i32()
    return [r.i32() for _ in range(n)]


def read_strings(r):
    n = r.i32()
    return [r.autostr() for _ in range(n)]


OBJ_TYPES = {0: 'QuickBackdrop', 1: 'Backdrop', 2: 'Active', 3: 'Text', 4: 'Question',
             5: 'Score', 6: 'Lives', 7: 'Counter', 8: 'RTF', 9: 'SubApplication'}


def read_object(r, ext_names):
    o = {}
    o['type'] = r.i32()
    o['handle'] = r.i32()
    o['name'] = r.autostr()
    o['transparent'] = r.i32()
    o['inkEffect'] = r.i32()
    o['inkParam'] = r.u32()
    o['antiAlias'] = r.i32()
    o['flags'] = r.i32()
    icon_type = r.i32()
    o['iconHandle'] = r.i32() if icon_type == 1 else None
    o['chunks'] = read_chunklist(r)
    t = o['type']
    o['typeName'] = OBJ_TYPES.get(t) or ext_names.get(t - 32, f'ext{t}')
    if t == 0:
        o['obstacle'] = r.i32(); o['collision'] = r.i32()
        o['width'] = r.i32(); o['height'] = r.i32()
        sh = {'borderSize': r.i32(), 'borderColor': r.color(), 'shape': r.i32(), 'fill': r.i32()}
        if sh['shape'] == 1:
            sh['lineFlags'] = r.i32()
        elif sh['fill'] == 1:
            sh['color1'] = r.color()
        elif sh['fill'] == 2:
            sh['color1'] = r.color(); sh['color2'] = r.color(); sh['vertical'] = r.i32()
        elif sh['fill'] == 3:
            sh['image'] = r.i32()
        o['shape'] = sh
        return o
    if t == 1:
        o['obstacle'] = r.i32(); o['collision'] = r.i32()
        o['image'] = r.i32()
        return o
    read_common(r, o)
    if t == 2 or t >= 32:
        o['_tail'] = r.u8()
    if t == 2:
        anims = []
        n = r.i32()
        for _ in range(n):
            a = {'name': r.autostr(), 'dirs': []}
            nd = r.i32()
            for _ in range(nd):
                d = {'index': r.i32(), 'minSpeed': r.i32(), 'maxSpeed': r.i32(),
                     'repeat': r.i32(), 'backTo': r.i32()}
                nf = r.i32()
                d['frames'] = [r.i32() for _ in range(nf)]
                a['dirs'].append(d)
            anims.append(a)
        o['animations'] = anims
    elif t == 3:
        o['width'] = r.u32(); o['height'] = r.u32(); o['font'] = r.u32()
        o['color'] = r.color(); o['textFlags'] = r.u32(); o['_unk'] = r.u32()
        n = r.u32()
        o['paragraphs'] = [{'text': r.autostr(), 'flags': r.u32()} for _ in range(n)]
    elif t in (5, 6, 7):
        o['value'] = r.i32(); o['min'] = r.i32(); o['max'] = r.i32()
        o['displayType'] = r.i32(); o['countFlags'] = r.i32()
        o['color1'] = r.color(); o['color2'] = r.color(); o['vertical'] = r.i32()
        o['countType'] = r.i32(); o['width'] = r.i32(); o['height'] = r.i32()
        n = r.i32()
        o['images'] = [r.i32() for _ in range(n)]
        o['font'] = r.i32()
    elif t >= 32:
        o['extType'] = r.i32()
        if o['extType'] == -1:
            o['extName'] = r.autostr(); o['extFile'] = r.autostr(); o['extMagic'] = r.u32()
            o['extSub'] = r.autostr()
        size = r.i32()
        o['extData'] = r.bytes(size).hex()
    else:
        raise ValueError(f"unsupported object type {t} ({o['name']})")
    return o


def read_frame_head(r, ext_names):
    f = {}
    f['handle'] = r.i32()
    f['name'] = r.autostr()
    f['width'] = r.i32(); f['height'] = r.i32()
    f['background'] = r.color()
    f['flags'] = r.u32()
    f['maxObjects'] = r.i32()
    f['password'] = r.autostr()
    r.i32()
    f['lastView'] = [r.i32(), r.i32()]
    ps = r.i32(); r.skip(ps * 4)
    f['stamp'] = r.i32()
    f['activeLayer'] = r.i32()
    nl = r.i32()
    f['layers'] = [{'name': r.autostr(), 'flags': r.u32(), 'xCoef': r.f32(), 'yCoef': r.f32()} for _ in range(nl)]
    f['fadeIn'] = read_transition(r) if r.u8() else None
    f['fadeOut'] = read_transition(r) if r.u8() else None
    n = r.i32()
    f['objects'] = [read_object(r, ext_names) for _ in range(n)]
    n = r.i32()
    folders = []
    for _ in range(n):
        k = r.u32()
        if k == 0x70000004:
            nm = r.autostr(); c = r.u32()
            folders.append({'name': nm, 'items': [r.u32() for _ in range(c)]})
        else:
            folders.append({'name': None, 'items': [r.u32()]})
    f['folders'] = folders
    n = r.i32()
    insts = []
    for _ in range(n):
        insts.append(dict(x=r.i32(), y=r.i32(), layer=r.i32(), handle=r.i32(), flags=r.i32(),
                          parentType=r.i32(), item=r.i32(), parentHandle=r.i32()))
    f['instances'] = insts
    return f


# ---------------------------------------------------------------- events
SHORT_PARAMS = {3, 4, 10, 11, 12, 17, 26, 31, 43, 57, 58, 60, 61}
INT_PARAMS = {5, 25, 29, 34, 48, 56}
SAMPLE_PARAMS = {6, 7, 35, 36}
EXPR_PARAMS = {15, 22, 23, 27, 28, 45, 46, 52, 53, 54, 59, 62}
STRING_PARAMS = {40, 41, 64}


def read_expression(r):
    start = r.tell()
    ot = r.i16()
    num = r.i16()
    if ot == 0 and num == 0:
        return None
    size = r.u16()
    e = {'ot': ot, 'num': num}
    if ot == -1:
        if num == 0:
            e['value'] = r.i32()
        elif num == 3:
            e['value'] = r.cwstr()
        elif num == 23:
            e['value'] = r.f64()
    elif ot >= 2 or ot == -7:
        e['oi'] = r.u16()
        e['oil'] = r.i16()
        if num in (16, 19):
            e['value'] = r.i16()
    rest = start + size - r.tell()
    if rest > 0:
        e['raw'] = r.bytes(rest).hex()
    r.seek(start + size)
    return e


def read_position(r):
    return dict(oiParent=r.i16(), flags=r.u16(), x=r.i16(), y=r.i16(), slope=r.i16(), angle=r.i16(),
                direction=r.i32(), typeParent=r.i16(), oilParent=r.i16(), layer=r.i16())


def read_param(r):
    start = r.tell()
    size = r.i16()
    code = r.i16()
    p = {'code': code}
    end = start + size
    if code == 1:
        p['oil'] = r.i16(); p['oi'] = r.u16(); p['type'] = r.i16()
    elif code == 2:
        p['timer'] = r.i32(); p['loops'] = r.i32()
        if r.tell() + 2 <= end:
            p['comparison'] = r.i16()
    elif code in SHORT_PARAMS or code in (14, 44, 50):
        p['value'] = r.i16()
    elif code in INT_PARAMS:
        p['value'] = r.i32()
    elif code in SAMPLE_PARAMS:
        p['handle'] = r.i16(); p['flags'] = r.u16(); p['name'] = r.cwstr()
    elif code in (9, 21):
        p['pos'] = read_position(r); p['instance'] = r.u16(); p['oi'] = r.u16()
    elif code == 13:
        p['delay'] = r.i32(); p['compteur'] = r.i32()
    elif code in EXPR_PARAMS:
        p['comparison'] = r.i16()
        ex = []
        while r.tell() < end:
            e = read_expression(r)
            if e is None:
                break
            ex.append(e)
        p['exp'] = ex
    elif code == 16:
        p['pos'] = read_position(r)
    elif code == 19:
        p['zone'] = [r.i16(), r.i16(), r.i16(), r.i16()]
    elif code == 24:
        p['color'] = r.color()
    elif code == 32:
        p['click'] = r.u8(); p['double'] = r.u8()
    elif code == 38:
        p['flags'] = r.u16(); p['id'] = r.u16()
        rest = r.bytes(end - r.tell())
        try:
            p['name'] = rest.decode('utf-16-le').split('\0')[0]
        except Exception:
            p['name'] = rest.split(b'\0')[0].decode('latin-1')
        p['raw'] = rest.hex()
    elif code == 39:
        p['pointer'] = r.i32(); p['id'] = r.i16()
    elif code in STRING_PARAMS:
        p['value'] = r.cwstr()
    elif code in (47, 51):
        p['value'] = [r.i16(), r.i16()]
    if r.tell() < end and 'raw' not in p:
        p['raw'] = r.bytes(end - r.tell()).hex()
    r.seek(end)
    return p


def read_cond_or_act(r, is_cond):
    start = r.tell()
    size = r.u16()
    c = {'ot': r.i16(), 'num': r.i16(), 'oi': r.u16(), 'oil': r.i16(),
         'flags': r.u8(), 'otherFlags': r.u8()}
    np = r.u8()
    c['defType'] = r.u8()
    if is_cond:
        c['id'] = r.i16()
    c['params'] = [read_param(r) for _ in range(np)]
    r.seek(start + size)
    return c


def read_events(r):
    ev = {'version': r.u16(), 'frameType': r.u16(), 'groups': [], 'objects': [], 'comments': None}
    while True:
        tag = r.ascii(4)
        if tag == 'Evts':
            size = r.u32()
            end = r.tell() + size
            while r.tell() < end:
                gs = r.tell()
                gsize = -r.i16()
                nc = r.u8(); na = r.u8()
                g = {'flags': r.u16(), 'restrict': r.i16(), 'restrictCpt': r.i16(),
                     'identifier': r.i16(), 'undo': r.i16()}
                g['conds'] = [read_cond_or_act(r, True) for _ in range(nc)]
                g['acts'] = [read_cond_or_act(r, False) for _ in range(na)]
                r.seek(gs + gsize)
                ev['groups'].append(g)
            r.seek(end)
        elif tag == 'Rems':
            size = r.u32()
            ev['comments'] = r.bytes(size).hex()
        elif tag == 'EvOb':
            n = r.u32()
            for _ in range(n):
                o = {'handle': r.u32(), 'objType': r.u16(), 'itemType': r.u16(),
                     'name': r.autostr(), 'typeName': r.autostr(), 'flags': r.u16()}
                if o['objType'] == 1:
                    o['itemHandle'] = r.u32(); o['instanceHandle'] = r.i32()
                elif o['objType'] == 2:
                    o['code'] = r.ascii(4)
                    if o['code'] == 'OIC2':
                        r.skip(r.i32())
                if o['objType'] == 3:
                    o['systemQualifier'] = r.u16()
                ev['objects'].append(o)
        else:
            ev['_stopTag'] = tag
            break
    return ev
