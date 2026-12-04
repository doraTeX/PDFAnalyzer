"""Presence checks; references are not proof that visible ink is produced."""
from app.inspection import Objects


def resource_checks(structure, resources, pages):
    objects = Objects(structure)
    groups = {key: {'key': key, 'severity': 'info', 'checked': 0, 'findings': []}
              for key in ('colorSpaces', 'transparency', 'overprint')}
    byref = {}
    for resource in resources:
        if resource.get('ref'):
            byref.setdefault(resource['ref'], []).extend(resource.get('uses', []))

    def add(key, description, ref=None, uses=()):
        group = groups[key]
        group['checked'] += 1
        unique = {(u['page'], u['key']): u for u in uses}
        group['findings'].append({'code': 'printSetting', 'ref': ref,
            'values': {'setting': description}, 'usage': 'referenced' if unique else 'definition',
            'pages': [{'page': u['page'], 'use': u} for u in unique.values()]})

    def color(value, depth=0):
        if depth > 8: return '…'
        value = objects.get(value)
        if isinstance(value, str): return value
        if not isinstance(value, list) or not value: return '?'
        family = value[0]
        if family == '/ICCBased' and len(value) > 1:
            profile = objects.get(value[1])
            return f'/ICCBased (N={profile.get("/N", "?")})' if isinstance(profile, dict) else '/ICCBased (?)'
        if family in ('/Indexed', '/Pattern') and len(value) > 1:
            return f'{family} → {color(value[1], depth+1)}'
        if family in ('/Separation', '/DeviceN') and len(value) > 2:
            return f'{family} {value[1]} → {color(value[2], depth+1)}'
        return str(family)

    colors = {}
    for resource in resources:
        if resource['category'] in ('ColorSpace', 'DirectColorSpace'):
            label = color(resource.get('value'))
            colors.setdefault((resource.get('ref'), label), []).extend(resource.get('uses', []))
    for (ref, label), uses in colors.items(): add('colorSpaces', label, ref, uses)
    page_refs = {p['ref']: p for p in pages}
    resource_refs = {r.get('ref') for r in resources}
    records = [(ref.removeprefix('obj:'), wrapped, byref.get(ref.removeprefix('obj:'), [])) for ref, wrapped in objects.objects.items()]
    records.extend((None, {'value': objects.get(r.get('value'))}, r.get('uses', []))
                   for r in resources if not r.get('ref') and r['category'] in ('ExtGState', 'Image', 'Form', 'Shading'))
    output_intents = False
    for ref, wrapped, uses in records:
        data = wrapped.get('value', wrapped.get('stream', {}).get('dict'))
        if not isinstance(data, dict): continue
        # Page transparency groups are effective on their page, not resource commands.
        page = page_refs.get(ref)
        group = objects.get(data.get('/Group'))
        if isinstance(group, dict) and group.get('/S') == '/Transparency':
            add('transparency', '/Group /Transparency', ref, uses)
            if page: groups['transparency']['findings'][-1].update(page=page['number'], usage='page')
            if '/CS' in group: add('colorSpaces', color(group['/CS']), ref, uses)
        if data.get('/Subtype') == '/Image' and '/ColorSpace' in data:
            token = (None, color(data['/ColorSpace']))
            # Include image declarations even if no page resources reference them.
            if ref not in resource_refs:
                add('colorSpaces', color(data['/ColorSpace']), ref)
        if '/ColorSpace' in data and isinstance(data.get('/ShadingType'), (int, float)):
            add('colorSpaces', color(data['/ColorSpace']), ref, uses)
        for key in ('/ca', '/CA'):
            value = objects.get(data.get(key))
            if isinstance(value, (int, float)) and not isinstance(value, bool) and value < 1:
                add('transparency', f'{key} {value}', ref, uses)
        mask = objects.get(data.get('/SMask'))
        if mask is not None and mask != '/None': add('transparency', '/SMask', ref, uses)
        blend = objects.get(data.get('/BM'))
        if blend is not None and blend not in ('/Normal', '/Compatible'):
            add('transparency', f'/BM {blend}', ref, uses)
        if data.get('/SMaskInData') in (1, 2): add('transparency', f'/SMaskInData {data["/SMaskInData"]}', ref, uses)
        if data.get('/OP') is True or data.get('/op') is True:
            add('overprint', f'/OP {data.get("/OP", False)} · /op {data.get("/op", data.get("/OP", False))} · /OPM {data.get("/OPM", 0)}', ref, uses)
        if data.get('/Type') == '/Catalog':
            intents = objects.get(data.get('/OutputIntents', []))
            if isinstance(intents, list):
                for item in intents:
                    intent = objects.get(item)
                    if isinstance(intent, dict):
                        output_intents = True
                        identifier = str(intent.get('/OutputConditionIdentifier', '?')).removeprefix('u:')
                        add('colorSpaces', f'/OutputIntent {intent.get("/S", "?")} · {identifier} · /DestOutputProfile {intent.get("/DestOutputProfile", "—")}', ref)
                        groups['colorSpaces']['findings'][-1]['usage'] = 'document'
    if not output_intents:
        groups['colorSpaces']['findings'].append({'code': 'noOutputIntent', 'values': {}})
    for key in ('transparency', 'overprint'):
        groups[key]['checked'] = len(objects.objects)
    return list(groups.values())
