"""Scoped print checks; these results are not PDF/X conformance validation."""
import math
from app.inspection import Objects


def print_checks(structure, pages, resources, glyphs=None):
    objects = Objects(structure)
    groups = {key: {'key': key, 'findings': [], 'checked': 0} for key in
              ('fonts', 'resolution', 'bleed', 'features', 'internalLinks', 'externalActions')}
    def add(group, code, *, ref=None, page=None, use=None, **values):
        groups[group]['findings'].append({'code': code, 'ref': ref, 'page': page,
                                         'use': use, 'values': values})
    for resource in resources:
        if resource['category'] == 'Font':
            groups['fonts']['checked'] += 1
            if not resource.get('font', {}).get('embedded'):
                add('fonts', 'unembeddedFont', ref=resource.get('ref'),
                    name=resource.get('font', {}).get('name', '?'))
            if resource.get('font', {}).get('type') == 'Type 3':
                add('fonts', 'type3Font', ref=resource.get('ref'),
                    name=resource.get('font', {}).get('name', '?'))
        if resource['category'] == 'Image':
            for use in resource.get('uses', []):
                if use.get('role') != 'operator': continue
                ppi = use.get('ppi')
                if not ppi or not all(isinstance(v, (float, int)) and math.isfinite(v) and v > 0 for v in ppi):
                    add('resolution', 'unknownResolution', ref=resource.get('ref'), page=use['page'], use=use)
                    continue
                groups['resolution']['checked'] += 1
                if min(ppi) < 300:
                    add('resolution', 'lowResolution', ref=resource.get('ref'), page=use['page'], use=use,
                        ppi=round(min(ppi), 1))
    for page in pages:
        boxes = page.get('boxes', {})
        trim, bleed = boxes.get('TrimBox', {}), boxes.get('BleedBox', {})
        if trim.get('source') != 'explicit' or bleed.get('source') != 'explicit':
            add('bleed', 'unspecifiedBleed', ref=page['ref'], page=page['number'])
            continue
        a, b = trim.get('rect'), bleed.get('rect')
        if not a or not b:
            add('bleed', 'unspecifiedBleed', ref=page['ref'], page=page['number']); continue
        groups['bleed']['checked'] += 1
        margins = [a[0]-b[0], a[1]-b[1], b[2]-a[2], b[3]-a[3]]
        mm = [x * page.get('user_unit', 1) * 25.4 / 72 for x in margins]
        if min(mm) < 3 - 0.01:
            add('bleed', 'shortBleed', ref=page['ref'], page=page['number'], mm=round(min(mm), 2))
    # Presence inspection, including unused objects, is intentionally labelled as such.
    for ref, wrapped in objects.objects.items():
        data = wrapped.get('value', wrapped.get('stream', {}).get('dict'))
        if not isinstance(data, (dict, list)): continue
        for key in ('features', 'internalLinks', 'externalActions'):
            groups[key]['checked'] += 1
        found = set(); stack = [data]
        while stack:
            item = stack.pop()
            if isinstance(item, list): stack.extend(item); continue
            if not isinstance(item, dict): continue
            if item.get('/Type') in ('/OCG', '/OCMD') or '/OCProperties' in item: found.add('optionalContent')
            if item.get('/Subtype') in ('/Movie', '/Sound', '/Screen', '/RichMedia'): found.add('multimedia')
            if '/JS' in item or item.get('/S') == '/JavaScript': found.add('javascript')
            action = item.get('/S')
            if action in ('/GoTo', '/Named') or '/Dest' in item:
                found.add('internalLinks')
            elif action in ('/GoToR', '/GoToE', '/Launch', '/Thread', '/URI', '/Sound', '/Movie',
                            '/Hide', '/SubmitForm', '/ResetForm', '/ImportData', '/JavaScript',
                            '/SetOCGState', '/Rendition', '/Trans', '/GoTo3DView', '/RichMedia'):
                found.add('externalActions')
            elif item.get('/Type') == '/Action':
                found.add('externalActions')
            stack.extend(v for v in item.values() if isinstance(v, (dict, list)))
        for code in sorted(found): add(code if code in ('internalLinks', 'externalActions') else 'features', code, ref=ref[4:] if ref.startswith('obj:') else None)
    groups['internalLinks']['severity'] = 'info'
    bleed = groups['bleed']['findings']
    if len(pages) > 1 and len(bleed) == len(pages) and all(f['code'] == 'unspecifiedBleed' for f in bleed):
        groups['bleed']['findings'] = [{
            'code': 'allUnspecifiedBleed', 'ref': None, 'page': None, 'use': None,
            'values': {'count': len(pages)}, 'pages': bleed,
        }]
    from app.print_resources import resource_checks
    extras = resource_checks(structure, resources, pages)
    extras.append(glyphs or {'key':'glyphs','checked':0,'findings':[]})
    from app.print_preflight import preflight_checks
    extras.extend(preflight_checks(structure, pages, resources))
    return {'version': 3, 'minimum_ppi': 300, 'minimum_bleed_mm': 3, 'groups': list(groups.values()) + extras}
