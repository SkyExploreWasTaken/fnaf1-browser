"""Human-readable names for Fusion conditions/actions/expressions (filled in below)."""
COND = {
    (-1, -1): 'Always', (-1, -2): 'Never', (-1, -3): 'Compare', (-1, -4): 'RestrictActionsFor',
    (-1, -5): 'Repeat', (-1, -6): 'RunOnce', (-1, -7): 'OnlyOneActionWhenEventLoops',
    (-1, -8): 'CompareGlobalValue', (-1, -10): 'GroupStart', (-1, -11): 'GroupEnd',
    (-3, -1): 'StartOfFrame', (-3, -2): 'EndOfFrame',
    (-4, -1): 'TimerGreater', (-4, -2): 'TimerLess', (-4, -7): 'TimerEquals', (-4, -8): 'Every',
    (-6, -1): 'UponPressingKey', (-6, -2): 'RepeatWhileKeyPressed', (-6, -4): 'MouseOverObject',
    (-6, -5): 'UserClicks', (-6, -7): 'UserClicksOnObject',
    (2, -1): 'CompareAnimFrame', (2, -2): 'AnimationFinished', (2, -3): 'AnimationPlaying',
    (2, -4): 'IsOverlapping', (2, -7): 'MovementStopped', (2, -16): 'CompareY', (2, -17): 'CompareX',
    (2, -27): 'CompareAltVal', (2, -28): 'IsInvisible', (2, -29): 'IsVisible',
    (7, -81): 'CompareCounter',
}
ACT = {
    (-2, 1): 'StopAllSamples', (-2, 11): 'PlaySampleOnChannel', (-2, 12): 'PlayLoopingSampleOnChannel',
    (-2, 17): 'SetChannelVolume',
    (-3, 0): 'NextFrame', (-3, 2): 'JumpToFrame', (-3, 4): 'EndApplication', (-3, 8): 'CenterDisplayX',
    (-5, 0): 'CreateObject',
    (2, 1): 'SetPosition', (2, 2): 'SetX', (2, 3): 'SetY', (2, 17): 'ForceAnimation', (2, 24): 'Destroy',
    (2, 26): 'Hide', (2, 27): 'Show', (2, 31): 'SetAltVal', (2, 32): 'AddAltVal', (2, 33): 'SubAltVal',
    (2, 65): 'SetAlphaCoefficient',
    (7, 80): 'SetCounter', (7, 81): 'AddCounter', (7, 82): 'SubCounter',
    (33, 80): 'IniSetFile?', (33, 86): 'IniSetGroup/Item?', (33, 87): 'IniSetValue?',
}
EXPR = {
    (-1, 1): 'Random(', (2, 11): 'X?', (2, 16): 'AltVal', (7, 80): 'CounterValue',
    (33, 82): 'IniGetValue(', (34, 85): 'kcclock85(', (34, 86): 'kcclock86(',
}


def obj_name(ot, oi, objs):
    if ot < 0:
        return {-1: 'System', -2: 'Sound', -3: 'Frame', -4: 'Timer', -5: 'Create', -6: 'Mouse/Keyboard',
                -7: 'Player'}.get(ot, f'sys{ot}')
    o = objs.get(oi)
    return f"'{o['name']}'" if o else f'obj{oi}'


def fmt_exp(exps, objs):
    out = []
    for e in exps:
        k = (2 if 2 <= e['ot'] < 32 else e['ot'], e['num'])
        nm = EXPR.get((e['ot'], e['num'])) or EXPR.get(k)
        if e['ot'] == -1 and e['num'] == 0:
            out.append(str(e['value']))
        elif e['ot'] == -1 and e['num'] == 3:
            out.append(repr(e['value']))
        elif e['ot'] == -1 and e['num'] == 23:
            out.append(repr(e['value']))
        elif e['ot'] == 0:
            out.append({2: '+', 4: '-', 6: '*', 8: '/', 10: ' mod ', 12: '^', 14: ' and ', 16: ' or ', 18: ' xor '}.get(e['num'], f'op{e["num"]}'))
        elif e['ot'] == -1 and e['num'] == -1:
            out.append('(')
        elif e['ot'] == -1 and e['num'] == -2:
            out.append(')')
        elif e['ot'] == -1 and e['num'] == -3:
            out.append(',')
        else:
            who = obj_name(e['ot'], e.get('oi'), objs)
            base = nm or f"exp[{e['ot']},{e['num']}]"
            if 'value' in e and e['ot'] >= 2:
                base += f"#{e['value']}"
            if e.get('raw'):
                base += f"<{e['raw']}>"
            out.append(f"{base}({who})" if e['ot'] >= 2 or e['ot'] == -7 else base)
    return ''.join(out)


CMP = ['=', '<>', '<=', '<', '>=', '>']


def fmt_param(p, objs):
    c = p['code']
    if 'exp' in p:
        s = fmt_exp(p['exp'], objs)
        return f"{CMP[p['comparison']] if 0 <= p['comparison'] < 6 else '?'} {s}" if c in (22, 23, 27, 28) and p['comparison'] else s
    if c == 1:
        return f"obj {obj_name(p['type'], p['oi'], objs)}"
    if c == 2:
        return f"time {p['timer']}ms"
    if c == 13:
        return f"every {p['delay']}ms"
    if c in (6, 7, 35, 36):
        return f"sample '{p['name']}' (h{p['handle']}, fl{p['flags']})"
    if c == 50:
        return f"AltVal{chr(65 + p['value']) if p['value'] < 26 else p['value']}"
    if c == 14:
        return f"key {p['value']}"
    if c == 38:
        return f"group '{p['name']}' id{p['id']} fl{p['flags']}"
    if c == 16 or c == 9:
        pos = p['pos']
        s = f"pos({pos['x']},{pos['y']} rel={pos['oiParent']} fl={pos['flags']} layer={pos['layer']})"
        if c == 9:
            s += f" create oi={p['oi']}"
        return s
    if 'value' in p:
        return f"p{c}={p['value']}"
    return f"p{c}{ {k: v for k, v in p.items() if k != 'code'} }"


def fmt_ca(c, objs, table):
    nm = table.get((c['ot'], c['num'])) or table.get((2 if 2 <= c['ot'] < 32 else c['ot'], c['num'])) or f"[{c['ot']},{c['num']}]"
    neg = 'NOT ' if c.get('otherFlags', 0) & 1 else ''
    ps = '; '.join(fmt_param(p, objs) for p in c['params'])
    return f"{neg}{obj_name(c['ot'], c['oi'], objs)}: {nm}({ps})"


def describe_group(gi, g, objs):
    lines = [f"  [{gi}]" + (f" flags={g['flags']:#x}" if g['flags'] else '')]
    for c in g['conds']:
        lines.append('      IF   ' + fmt_ca(c, objs, COND))
    for a in g['acts']:
        lines.append('      DO   ' + fmt_ca(a, objs, ACT))
    return lines
