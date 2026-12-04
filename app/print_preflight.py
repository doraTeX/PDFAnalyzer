"""Advisory checks on original PDF structure and traced path strokes."""
import math
from app.inspection import Objects, is_ref


def preflight_checks(structure, pages, resources):
    objects = Objects(structure)
    lines = {'key': 'thinLines', 'checked': 0, 'findings': []}
    annotations = {'key': 'annotations', 'severity': 'info', 'checked': 0, 'findings': []}
    ink = {'key': 'cmykAmounts', 'checked': 0, 'findings': []}
    states = {}
    for resource in resources:
        if resource.get('category') == 'ExtGState':
            for use in resource.get('uses', []):
                if use.get('role') == 'operator':
                    states[(use['page'], use['key'])] = objects.get(resource.get('value', resource.get('ref')))

    def finding(group, code, page, row=None, ref=None, **values):
        use = ({k: row[k] for k in ('key', 'stream', 'index')} | {'page': page['number']}) if row else None
        group['findings'].append({'code': code, 'page': page['number'], 'ref': ref,
                                  'use': use, 'values': values})

    def walk(rows, width, page, colors=None):
        colors = dict(colors or {'fill': None, 'stroke': None, 'fillSpace': None, 'strokeSpace': None})
        stack = []
        for row in rows:
            op = row['operator']
            if op == 'q':
                stack.append((width, colors.copy()))
            elif op == 'Q':
                width, colors = stack.pop() if stack else (None, dict.fromkeys(colors))
            elif op == 'w':
                nums = row.get('numbers', [])
                width = nums[0] if len(nums) == 1 else None
            elif op == 'gs':
                state = states.get((page['number'], row['key']))
                if not isinstance(state, dict):
                    width = None
                elif '/LW' in state:
                    width = objects.get(state['/LW'])
            if op in ('k', 'K', 'g', 'G', 'rg', 'RG', 'cs', 'CS', 'sc', 'SC', 'scn', 'SCN'):
                side = 'stroke' if op.isupper() else 'fill'
                if op.lower() in ('k', 'g', 'rg'):
                    colors[side + 'Space'] = '/DeviceCMYK' if op.lower() == 'k' else None
                elif op.lower() == 'cs':
                    names = row.get('names', [])
                    colors[side + 'Space'] = names[0] if len(names) == 1 else None
                numbers = row.get('numbers', [])
                colors[side] = (sum(max(0, min(1, x)) for x in numbers)
                                if op.lower() != 'cs' and colors[side + 'Space'] == '/DeviceCMYK'
                                and len(numbers) == 4 and all(isinstance(x, (int, float)) and math.isfinite(x) for x in numbers)
                                else None)
            for side, paints in [('fill', ('f', 'F', 'f*', 'B', 'B*', 'b', 'b*')),
                                 ('stroke', ('S', 's', 'B', 'B*', 'b', 'b*'))]:
                if op in paints and colors[side] is not None:
                    ink['checked'] += 1
                    if colors[side] > 3 + 1e-9:
                        finding(ink, 'highCmykFill' if side == 'fill' else 'highCmykStroke', page, row,
                                percent=round(colors[side] * 100, 1))
            if op in ('S', 's', 'B', 'B*', 'b', 'b*'):
                ctm = row.get('ctm', [])
                unit = page.get('user_unit', 1)
                nums = [width, unit, *ctm[:4]]
                if len(ctm) != 6 or not all(isinstance(x, (float, int)) and not isinstance(x, bool) and math.isfinite(x) for x in nums) or width < 0 or unit <= 0:
                    finding(lines, 'unknownLineWidth', page, row)
                else:
                    # Singular values bound the transformed width for all orientations.
                    a, b, c, d = ctm[:4]
                    high = (math.hypot(a+d, b-c) + math.hypot(a-d, b+c)) / 2
                    low = abs(a*d-b*c) / high if high else 0
                    lo, hi = width * low * unit, width * high * unit
                    lines['checked'] += 1
                    if width == 0:
                        finding(lines, 'hairline', page, row)
                    elif lo < .25:
                        finding(lines, 'thinLine', page, row, minimum=round(lo, 4), maximum=round(hi, 4))
            if row.get('children'):
                # A Form inherits graphics state but cannot change its caller's state.
                walk(row['children'], width, page, colors)

    for page in pages:
        walk(page.get('rows', []), 1, page)
        data = objects.get(page['ref'])
        entries = objects.get(data.get('/Annots', [])) if isinstance(data, dict) else []
        if not isinstance(entries, list):
            continue
        for entry in entries:
            annotation = objects.get(entry)
            if not isinstance(annotation, dict):
                continue
            annotations['checked'] += 1
            flags = objects.get(annotation.get('/F', 0))
            flags = flags if isinstance(flags, int) else 0
            # Hidden overrides Print. NoView does not prohibit printing.
            code = 'printedAnnotation' if flags & 4 and not flags & 2 else 'nonprintedAnnotation'
            finding(annotations, code, page, ref=entry if is_ref(entry) else page['ref'],
                    subtype=annotation.get('/Subtype', '?'))
            if annotation.get('/Subtype') == '/Widget':
                finding(annotations, 'formWidget', page, ref=entry if is_ref(entry) else page['ref'])
    return [lines, annotations, ink]
