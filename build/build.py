#!/usr/bin/env python3
"""Convert the canvas design files (src/*.dc.html) into JS template functions.

Each screen becomes `T.<Name> = (v) => `...`` in js/templates.js, and every
<style> block is merged into css/screens.css. Values that were fixed mock-ups in
the design are replaced with holes that the app fills from live data.
"""
import re, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')

EVENTS = {
    'onClick': 'data-click', 'onPointerDown': 'data-pdown', 'onPointerUp': 'data-pup',
    'onPointerLeave': 'data-pleave', 'onPointerCancel': 'data-pcancel', 'onKeyDown': 'data-kdown',
    'onKeyUp': 'data-kup', 'onContextMenu': 'data-ctx', 'onChange': 'data-input',
}
BLOBS = {
    '/_blob/aa9edc0801432ba82c9abef8516c6c2a': 'img/car_top.png',
    '/_blob/172913ac49189d0d09071a018ca306ff': 'img/car_side.png',
}


def rep(t, old, new, count=1, regex=False):
    if regex:
        n = len(re.findall(old, t, flags=re.S))
        if count is not None and n != count:
            sys.exit(f'regex {old[:60]!r}: expected {count}, found {n}')
        return re.sub(old, new, t, flags=re.S)
    n = t.count(old)
    if count is not None and n != count:
        sys.exit(f'{old[:70]!r}: expected {count}, found {n}')
    return t.replace(old, new)


def gcard(t, accent):
    """Live values for the G-map card shared by the recording screens."""
    t = rep(t, f'<path d="M258.1 89.2A124 124 0 0 1 271.1 123.5" stroke="{accent}"',
            f'<path d="${{v.gArc}}" stroke="{accent}"')
    t = rep(t, r'<polygon points="150,88\.6 [^"]*"', '<polygon points="${v.gEnv}"', regex=True)
    t = rep(t, '<circle cx="200.2" cy="137.4" r="13"', '<circle cx="${v.gx + 4}" cy="${v.gy + 5}" r="13"')
    t = rep(t, '<circle cx="196.2" cy="132.4" r="12"', '<circle cx="${v.gx}" cy="${v.gy}" r="12"')
    t = rep(t, r'aria-label="Gマップ。[^"]*"', 'aria-label="Gマップ。中央の車両図は上が前。"', regex=True)
    t = rep(t, f'font-weight: 700; color: {accent}">ACCEL</span>', f'font-weight: 700; color: {accent}">${{v.lonLabel}}</span>')
    t = rep(t, f'font-weight: 700; color: {accent}">RIGHT</span>', f'font-weight: 700; color: {accent}">${{v.latLabel}}</span>')
    t = rep(t, '>0.08</span>', '>${v.lonText}</span>')
    t = rep(t, '>0.21</span>', '>${v.latText}</span>')
    t = rep(t, f'<rect x="52" y="2" width="8.3" height="6" fill="{accent}">', f'<rect x="${{v.lonX}}" y="2" width="${{v.lonW}}" height="6" fill="{accent}">')
    t = rep(t, f'<rect x="52" y="2" width="21.8" height="6" fill="{accent}">', f'<rect x="${{v.latX}}" y="2" width="${{v.latW}}" height="6" fill="{accent}">')
    t = rep(t, '>6.9</span>', '>${v.yawText}</span>')
    t = rep(t, r'>RIGHT · 0\.5S AVG</span>', '>${v.yawSub}</span>', regex=True)
    t = rep(t, r'color: #(?:15181C|8C96A1)">[+-]\d\.\d</span>', 'color: ${v.gradeColor}">${v.gradeText}</span>', regex=True)
    t = rep(t, r'>(UPHILL|TILT ONLY) · 3S AVG</span>', '>${v.gradeSub}</span>', regex=True)
    return t


def stats_row(t, time_mock, avg_mock=None, max_mock=None):
    t = rep(t, f'line-height: 1.6">{time_mock}</span>', 'line-height: 1.6">${v.timeText}</span>')
    if avg_mock:
        t = rep(t, f'line-height: 1.6">{avg_mock}</span>', 'line-height: 1.6">${v.avgText}</span>')
    if max_mock:
        t = rep(t, f'line-height: 1.6">{max_mock}</span>', 'line-height: 1.6">${v.maxText}</span>')
    return t


def buttons(t, first, second):
    t = rep(t, f'<a href="{first[0]}.dc.html"', f'<a href="#" data-click="{first[1]}"')
    t = rep(t, f'<a href="{second[0]}.dc.html"', f'<a href="#" data-click="{second[1]}"')
    return t


def screen_main(t):
    t = rep(t, '<span style="color: #4A525C">10.10 SAT</span>', '<span style="color: #4A525C">${v.dateText}</span>')
    t = rep(t, r'<a href="LightRecording\.dc\.html" ref="\{\{ setLink \}\}"[^>]*>記録中画面へ</a>', '', regex=True)
    t = rep(t, '<a href="Main.dc.html"', '<a href="#" data-click="noop"')
    t = rep(t, '<a href="History.dc.html"', '<a href="#" data-click="goHistory"')
    return t


def screen_recording(t):
    t = rep(t, r'<g style="animation: gaugeStatic 1\.5s linear both">.*?</g>',
            '<g style="${v.gaugeStaticStyle}">${v.gaugeArcs}</g>', regex=True)
    # The opening sweep plays only when recording starts, not on every return to this screen.
    t = rep(t, 'style="opacity: 0; stroke-dashoffset: 100; animation: gaugeSweep 1.5s cubic-bezier(.4,0,.2,1) both"',
            'style="${v.gaugeSweepStyle}"')
    t = rep(t, r'aria-label="速度計。[^"]*"', 'aria-label="速度計"', regex=True)
    t = rep(t, 'font-size="78" text-anchor="middle">62</text>', 'font-size="${v.speedSize}" text-anchor="middle">${v.speedText}</text>')
    t = stats_row(t, '24:36')
    t = gcard(t, '#1F56E0')
    t = buttons(t, ('Paused', 'pause'), ('LightResult', 'end'))
    return t


def screen_gpslost(t):
    t = rep(t, r'aria-label="速度計。[^"]*"', 'aria-label="速度計。GPS途絶中"', regex=True)
    t = rep(t, '>GPS LOST 0:48</span>', '>GPS LOST ${v.lostText}</span>')
    t = stats_row(t, '24:36')
    t = gcard(t, '#1F56E0')
    t = buttons(t, ('Paused', 'pause'), ('LightResult', 'end'))
    return t


def screen_transam(t):
    t = rep(t, ' onClick="{{ replay }}"', '')
    t = rep(t, ' role="button" tabindex="0" aria-label="発動演出をもう一度再生"', '')
    t = rep(t, 'cursor: pointer; background: #D81B72', 'background: #D81B72')
    t = rep(t, '<sc-if value="{{ fxOn }}" hint-placeholder-val="{{ true }}"><svg role="img"', '<svg role="img"')
    t = rep(t, '</g></svg></sc-if>\n</div>\n<div>\n<div role="group"', '</g></svg>\n</div>\n<div>\n<div role="group"')
    t = rep(t, r'aria-label="速度バーメーター。[^"]*"', 'aria-label="速度バーメーター"', regex=True)
    t = rep(t, 'font-size="60">108</text>', 'font-size="60">${v.speedText}</text>')
    t = rep(t, r'(<g transform="translate\(0 220\) skewX\(-11\.31\) translate\(0 -220\)">)(?:<rect [^>]*></rect>)+',
            r'\1${v.bars}', regex=True)
    t = rep(t, r'aria-label="TRANS-AM 継続時間 [^"]*"', 'aria-label="TRANS-AM 継続時間"', regex=True)
    t = rep(t, 'text-shadow: 3px 3px 0 #8E0C48">02:36</span>', 'text-shadow: 3px 3px 0 #8E0C48">${v.taText}</span>')
    t = stats_row(t, '41:12')
    t = gcard(t, '#D81B72')
    t = buttons(t, ('Paused', 'pause'), ('LightResult', 'end'))
    return t


def screen_paused(t):
    t = rep(t, r'aria-label="休憩時間 [^"]*"', 'aria-label="休憩時間"', regex=True)
    t = rep(t, 'font-size="30" text-anchor="middle">12:40</text>', 'font-size="30" text-anchor="middle">${v.restText}</text>')
    t = rep(t, '<span style="background: #1F56E0; color: #FFFFFF;', '<span style="background: ${v.gpsColor}; color: #FFFFFF;')
    t = rep(t, 'padding: 2px 8px">GPS ACCEPTED</span>', 'padding: 2px 8px">${v.gpsLabel}</span>')
    t = stats_row(t, '31:05', '46.2', '98')
    t = buttons(t, ('LightRecording', 'resume'), ('LightResult', 'end'))
    return t


def screen_result(t):
    t = rep(t, '<a href="History.dc.html" aria-label="履歴へ戻る"', '<a href="#" data-click="back" aria-label="履歴へ戻る"')
    t = rep(t, '>10.04 SUN 09:14 – 10:27 / 休憩 15分</div>', '>${v.subText}</div>')
    t = rep(t, 'placeholder="10月4日（日）のドライブ"', 'placeholder="${v.defaultTitle}"')
    # The gap note does not fit beside the title on a phone; it goes under the legend.
    t = rep(t, '<span>破線：GPS途絶 2分10秒</span>', '')
    t = rep(t, '<span style="font-size: 10px; color: #8C96A1">5 KM/H STEP</span>',
            '<span style="display: flex; justify-content: space-between; font-size: 10px; color: #8C96A1"><span>5 KM/H STEP</span><span style="font-family: \'Noto Sans JP\', sans-serif">${v.gapText}</span></span>')
    t = rep(t, r'(viewBox="0 0 342 196" fill="none"><path d="M0 49h342[^"]*" stroke="#E6EAEE" stroke-width="1"></path>).*?(</svg>)',
            r'\1${v.routeSvg}\2', regex=True)
    t = rep(t, 'line-height: 1.5">42.6<span', 'line-height: 1.5">${v.distText}<span')
    t = rep(t, '>うち推定 2.4 km</span>', '>${v.estText}</span>')
    t = rep(t, 'line-height: 1.5">58:12</span>', 'line-height: 1.5">${v.timeText}</span>')
    t = rep(t, 'line-height: 1.5">43.9<span', 'line-height: 1.5">${v.avgText}<span')
    t = rep(t, 'line-height: 1.5">98<span', 'line-height: 1.5">${v.maxText}<span')
    t = rep(t, r'aria-label="全区間のGマップ。[^"]*"', 'aria-label="全区間のGマップ"', regex=True)
    t = rep(t, r'<polygon points="150,76 [^"]*"', '<polygon points="${v.gEnv}"', regex=True)
    t = rep(t, r'(<g fill="#1F56E0" fill-opacity="0\.6">)(?:<circle [^>]*></circle>)+(</g>)', r'\1${v.gDots}\2', regex=True)
    t = rep(t, '>0.31 G</span>', '>${v.gAccel} G</span>')
    t = rep(t, '>0.42 G</span>', '>${v.gBrake} G</span>')
    t = rep(t, '>0.38 G</span>', '>${v.gLeft} G</span>')
    t = rep(t, '>0.35 G</span>', '>${v.gRight} G</span>')
    t = rep(t, '<span>累積上昇 520 M</span>', '<span>累積上昇 ${v.climb} M</span>')
    t = rep(t, '<span>450</span><span>225</span><span>0</span>', '<span>${v.altTop}</span><span>${v.altMid}</span><span>${v.altBot}</span>')
    t = rep(t, r'aria-label="走行距離に対する標高の推移。[^"]*"', 'aria-label="走行距離に対する標高の推移"', regex=True)
    t = rep(t, r'<path d="M0 92 L30 88[^"]*" fill="#7FDCF5"', '<path d="${v.altFill}" fill="#7FDCF5"', regex=True)
    t = rep(t, r'<path d="M0 92 L30 88[^"]*" stroke="#1F56E0"', '<path d="${v.altLine}" stroke="#1F56E0"', regex=True)
    t = rep(t, '<span>0 KM</span><span>14</span><span>28</span><span>42.6</span>',
            '<span>0 KM</span><span>${v.d1}</span><span>${v.d2}</span><span>${v.d3}</span>')
    t = rep(t, '<span>最高 412 m</span><span>最低 38 m</span>', '<span>最高 ${v.altMax} m</span><span>最低 ${v.altMin} m</span>')
    t = rep(t, '<button type="button" style="height: 52px;', '<button type="button" data-click="deleteDrive" style="height: 52px;')
    # the page grows with its content instead of a fixed 1080px canvas
    t = rep(t, 'width: 390px; height: 1080px; box-sizing: border-box;', 'width: 390px; min-height: 1080px; box-sizing: border-box;')
    return t


def screen_history(t):
    t = rep(t, 'line-height: 1.5; color: #7FDCF5">102</span>', 'line-height: 1.5; color: #7FDCF5">${v.recMax}</span>')
    t = rep(t, '>KM/H ・ 10.03</span>', '>KM/H ・ ${v.recMaxDate}</span>')
    t = rep(t, 'line-height: 1.5; color: #7FDCF5">9.1</span>', 'line-height: 1.5; color: #7FDCF5">${v.recAcc}</span>')
    t = rep(t, 'line-height: 1.5; color: #7FDCF5">61.3</span>', 'line-height: 1.5; color: #7FDCF5">${v.recDist}</span>')
    t = rep(t, '>KM ・ 10.03</span>', '>KM ・ ${v.recDistDate}</span>')
    # list items: keep the first card as the item template
    items = re.findall(r'<a href="LightResult\.dc\.html".*?</a>\n', t, flags=re.S)
    if len(items) != 3:
        sys.exit('history: expected 3 items')
    item = items[0]
    item = rep(item, '<a href="LightResult.dc.html"', '<a href="#" data-click="openDrive" data-id="${d.id}"')
    item = rep(item, r'(<svg aria-hidden="true" width="56" height="56" viewBox="0 0 56 56" fill="none" style="[^"]*">).*?(</svg>)',
               r'\1${d.thumb}\2', regex=True)
    item = rep(item, 'font-weight: 700">10月4日（日）のドライブ</span>', 'font-weight: 700">${d.title}</span>')
    item = rep(item, 'color: #4A525C">10月4日（日）9:14</span>', 'color: #4A525C">${d.when}</span>')
    item = rep(item, 'line-height: 1.6">42.6 KM / 58:12</span>', 'line-height: 1.6">${d.summary}</span>')
    item = rep(item, 'color: #4A525C">平均 43.9 ・ 最高 98 km/h ・ 最大 0.42 G</span>', 'color: #4A525C">${d.detail}</span>')
    start = t.index(items[0])
    end = t.index(items[2]) + len(items[2])
    t = t[:start] + '${v.empty}${v.items.map((d) => `' + item.replace('`', '\\`') + '`).join(\'\')}' + t[end:]
    t = rep(t, r'<button type="button" style="height: 48px;.*?9月以前の記録を見る</button>\n', '', regex=True)
    # the list scrolls inside the fixed-height screen
    t = rep(t, '<div style="flex-grow: 1; padding: 14px 20px 0; display: flex; flex-direction: column; gap: 8px">',
            '<div style="flex-grow: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 14px 20px 12px; display: flex; flex-direction: column; gap: 8px">')
    t = rep(t, '<a href="Main.dc.html"', '<a href="#" data-click="goMain"')
    t = rep(t, '<a href="History.dc.html"', '<a href="#" data-click="noop"')
    return t


SCREENS = [
    ('Main', 'Main.dc.html', screen_main),
    ('Recording', 'LightRecording.dc.html', screen_recording),
    ('GpsLost', 'GpsLost.dc.html', screen_gpslost),
    ('TransAm', 'TransAm.dc.html', screen_transam),
    ('Paused', 'Paused.dc.html', screen_paused),
    ('Result', 'LightResult.dc.html', screen_result),
    ('History', 'History.dc.html', screen_history),
]


def inertial_gmap(t):
    """G-maps show the force the driver feels (accelerating pushes the dot back,
    braking pushes it forward, a right turn pushes it left), so the axis labels
    swap ends compared with the design file."""
    t = rep(t, '<text x="150" y="31">ACCEL</text><text x="150" y="279">BRAKE</text>',
            '<text x="150" y="31">BRAKE</text><text x="150" y="279">ACCEL</text>', count=None)
    t = re.sub(r'(<text x="26" y="155" transform="rotate\(-90 26 150\)">)LEFT(</text>)', r'\1RIGHT\2', t)
    t = re.sub(r'(<text x="274" y="155" transform="rotate\(90 274 150\)">)RIGHT(</text>)', r'\1LEFT\2', t)
    t = rep(t, '<text x="158" y="50">加速</text><text x="158" y="266">減速</text><text x="36" y="142">左</text><text x="250" y="142">右</text>',
            '<text x="158" y="50">減速</text><text x="158" y="266">加速</text><text x="36" y="142">右</text><text x="250" y="142">左</text>', count=None)
    return t


LIVE_TIME_OLD = ("<span style=\"font-family: 'Share Tech Mono', monospace; font-size: 11px; color: #4A525C\">TIME 経過</span>\n"
                 "<span style=\"font-size: 19px; line-height: 1.6\">${v.timeText}</span>")
LIVE_TIME_NEW = ("<span style=\"font-family: 'Share Tech Mono', 'Noto Sans JP', monospace; font-size: 11px; color: #4A525C\">DRIVE 運転</span>\n"
                 "<span style=\"font-size: 19px; line-height: 1.6\">${v.timeText}</span>\n"
                 "<span style=\"font-family: 'Share Tech Mono', monospace; font-size: 10px; line-height: 1.2; color: #4A525C; white-space: nowrap\">TOTAL ${v.totalText}</span>")
RESULT_TIME_OLD = ("TIME 走行時間</span>\n<span style=\"font-size: 22px; line-height: 1.5\">${v.timeText}</span>\n"
                   "<span style=\"font-family: 'Noto Sans JP', sans-serif; font-size: 11px; color: #4A525C\">休憩を除く</span>")
RESULT_TIME_NEW = ("TIME 運転時間</span>\n<span style=\"font-size: 22px; line-height: 1.5\">${v.timeText}</span>\n"
                   "<span style=\"font-family: 'Noto Sans JP', sans-serif; font-size: 11px; color: #4A525C\">合計 ${v.totalText}（停車・休憩含む）</span>")


def two_times(t):
    """Driving time (stops and pauses excluded) plus the total time since the start."""
    t = rep(t, LIVE_TIME_OLD, LIVE_TIME_NEW, count=None)
    t = rep(t, LIVE_TIME_OLD.replace("'Share Tech Mono', monospace", "'Share Tech Mono', 'Noto Sans JP', monospace"), LIVE_TIME_NEW, count=None)
    return rep(t, RESULT_TIME_OLD, RESULT_TIME_NEW, count=None)


def convert(t):
    body = t[t.index('</helmet>') + len('</helmet>'):t.index('</x-dc>')].strip()
    for k, v in BLOBS.items():
        body = body.replace(k, v)
    for k, v in EVENTS.items():
        body = re.sub(k + r'="\{\{ *(\w+) *\}\}"', v + r'="\1"', body)
    # sc-for (only the background keys use it)
    def for_sub(m):
        lst, var, inner = m.group(1), m.group(2), m.group(3)
        inner = re.sub(r'\{\{ *' + var + r'\.(\w+) *\}\}', r'${' + var + r'.\1}', inner)
        return '${v.' + lst + '.map((' + var + ') => `' + inner + '`).join(\'\')}'
    body = re.sub(r'<sc-for list="\{\{ *(\w+) *\}\}" as="(\w+)"[^>]*>(.*?)</sc-for>', for_sub, body, flags=re.S)
    # sc-if, innermost first
    pat = re.compile(r'<sc-if value="\{\{ *(\w+) *\}\}"[^>]*>((?:(?!<sc-if).)*?)</sc-if>', re.S)
    while pat.search(body):
        body = pat.sub(lambda m: '${v.' + m.group(1) + ' ? `' + m.group(2) + '` : \'\'}', body)
    body = re.sub(r'\{\{ *(\w+) *\}\}', r'${v.\1}', body)
    if '{{' in body:
        sys.exit('unconverted hole: ' + body[body.index('{{'):][:80])
    return body


def main():
    css, seen = [], set()
    out = ['// Generated by build/build.py from the canvas design files. Do not edit by hand.',
           'export const T = {};']
    for name, fn, fix in SCREENS:
        t = open(os.path.join(SRC, fn), encoding='utf-8').read()
        style = re.search(r'<style>(.*?)</style>', t, re.S).group(1)
        for line in style.strip().split('\n'):
            line = line.strip()
            if line and line not in seen and not line.startswith(('body{', 'a{', '@media')):
                seen.add(line)
                css.append(line)
        t = two_times(inertial_gmap(fix(t)))
        body = convert(t)
        out.append(f'T.{name} = (v) => `{body}`;')
    css.append('@media (prefers-reduced-motion: reduce){.screen *{animation:none !important}}')
    open(os.path.join(ROOT, 'js', 'templates.js'), 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    open(os.path.join(ROOT, 'css', 'screens.css'), 'w', encoding='utf-8').write('\n'.join(css) + '\n')
    print('ok', [s[0] for s in SCREENS])


if __name__ == '__main__':
    main()
