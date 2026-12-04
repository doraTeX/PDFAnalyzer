"""Lossless transport representation; the full manifest remains downloadable."""
def compact_manifest(manifest):
    resources = {r['id']: r for r in manifest['resources']}
    stack = [row for page in manifest['pages'] for row in page['rows']]
    while stack:
        row = stack.pop()
        stack.extend(row.get('children', []))
        for key, value in manifest['sources'][row['id']].items():
            if key != 'id' and row.get(key) == value:
                del row[key]
        font = row.get('font')
        if font and font.get('resource_id') in resources:
            resource = resources[font['resource_id']]
            base = {**resource['font'], 'ref': resource['ref']}
            row['font'] = {k: v for k, v in font.items() if k not in base or base[k] != v}
    manifest['transport_version'] = 1
    return manifest



def write_page_manifests(manifest, folder):
    """Split compact commands; keep the document catalog and inventory global."""
    import json
    sources=manifest["sources"]
    stream_pages={}
    pages=[]
    for page in manifest["pages"]:
        ids=set();refs=set();stack=list(page["rows"])
        while stack:
            row=stack.pop();ids.add(row["id"])
            refs.add(sources[row["id"]]["stream"]);stack.extend(row.get("children",[]))
        for ref in refs:stream_pages.setdefault(ref,[]).append(page["number"])
        payload={"page":page,"sources":{key:sources[key] for key in ids},"transport_version":1}
        (folder/f"manifest-page-{page['number']}.json").write_text(json.dumps(payload,separators=(",",":")))
        pages.append({k:v for k,v in page.items() if k!="rows"})
    index={k:v for k,v in manifest.items() if k not in ("pages","sources","structure")}
    index.update(pages=pages,sources={},stream_pages=stream_pages,paged=True)
    (folder/"manifest-index.json").write_text(json.dumps(index,separators=(",",":")))
    (folder/"manifest-structure.json").write_text(json.dumps(manifest["structure"],separators=(",",":")))
