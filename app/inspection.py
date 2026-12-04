"""Resource indexes and on-demand byte inspection of the original PDF."""
from collections import defaultdict
import hashlib
import json
import math
import re
from pathlib import Path
from app.page_boxes import page_boxes

REF = re.compile(r"^(\d+) (\d+) R$")
CATEGORIES = ("Font", "XObject", "ColorSpace", "ExtGState", "Pattern", "Shading", "Properties")


def is_ref(value):
    return isinstance(value, str) and REF.fullmatch(value) is not None


class Objects:
    def __init__(self, structure):
        self.objects = structure["qpdf"][1]

    def get(self, value):
        seen = set()
        while is_ref(value) and value not in seen:
            seen.add(value)
            obj = self.objects.get("obj:" + value, {})
            value = obj.get("value", obj.get("stream", {}).get("dict", {}))
        return value

    def inherited(self, ref, name):
        seen = set()
        while is_ref(ref) and ref not in seen:
            seen.add(ref)
            obj = self.get(ref)
            if not isinstance(obj, dict):
                break
            if name in obj:
                return {"value": obj[name], "from": ref}
            ref = obj.get("/Parent")
        return None


def font_summary(value, objects):
    data = objects.get(value)
    if not isinstance(data, dict):
        return {}
    descendants = objects.get(data.get("/DescendantFonts", []))
    descendant = objects.get(descendants[0]) if isinstance(descendants, list) and descendants else data
    descendant = descendant if isinstance(descendant, dict) else {}
    descriptor = objects.get(descendant.get("/FontDescriptor", data.get("/FontDescriptor", {})))
    descriptor = descriptor if isinstance(descriptor, dict) else {}
    raw_name = str(data.get("/BaseFont", descriptor.get("/FontName", ""))).lstrip("/")
    subtype = descendant.get("/Subtype", data.get("/Subtype", "unknown"))
    kind = {"/CIDFontType0": "Type 1 (CID)", "/CIDFontType2": "TrueType (CID)",
            "/Type1": "Type 1", "/MMType1": "Multiple Master Type 1",
            "/TrueType": "TrueType", "/Type3": "Type 3"}.get(subtype, str(subtype).lstrip("/"))
    encoding = objects.get(data.get("/Encoding"))
    if isinstance(encoding, dict):
        encoding = encoding.get("/BaseEncoding", encoding.get("/CMapName", "Custom")) + (" + Differences" if "/Differences" in encoding else "")
    cid_info = objects.get(descendant.get("/CIDSystemInfo", {}))
    cid_info = cid_info if isinstance(cid_info, dict) else {}
    def pdf_text(value):
        value = objects.get(value)
        return value[2:] if isinstance(value, str) and value.startswith("u:") else value
    registry, ordering = pdf_text(cid_info.get("/Registry")), pdf_text(cid_info.get("/Ordering"))
    collection = f"{registry}-{ordering}" if isinstance(registry, str) and isinstance(ordering, str) else None
    mapping = ("to_unicode" if "/ToUnicode" in data else
               "standard" if registry == "Adobe" and ordering in ("Japan1", "GB1", "CNS1", "Korea1") else
               "font" if data.get("/Subtype") != "/Type0" else "unknown")
    embedded = any(key in descriptor for key in ("/FontFile", "/FontFile2", "/FontFile3")) or "/CharProcs" in data
    subset = bool(re.match(r"^[A-Z]{6}\+", raw_name))
    return {"name": re.sub(r"^[A-Z]{6}\+", "", raw_name) or "(unnamed)", "base_name": raw_name,
            "type": kind, "encoding": str(encoding or "Built-in").lstrip("/"),
            "embedded": embedded, "subset": subset, "to_unicode": "/ToUnicode" in data,
            "descriptor": descendant.get("/FontDescriptor", data.get("/FontDescriptor")),
            "unicode_mapping": mapping, "cid_collection": collection,
            "recorded_properties": {key: pdf_text(descriptor[key]) for key in
                ("/FontFamily", "/FontStretch", "/FontWeight", "/Flags", "/ItalicAngle", "/Ascent", "/Descent", "/Leading", "/CapHeight", "/XHeight") if key in descriptor}}


def inventory(structure, pages):
    objects = Objects(structure)
    entries = {}

    def add(category, value, page, name=None):
        token = value if is_ref(value) else hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:20]
        key = f"{category}:{token}"
        if key not in entries:
            data = objects.get(value)
            entry = {"id": key, "category": category, "value": value,
                     "ref": value if is_ref(value) else None, "names": [], "pages": [], "uses": []}
            if isinstance(data, dict):
                entry["subtype"] = data.get("/Subtype", data.get("/Type"))
                length = objects.get(data.get("/Length", 0))
                entry["bytes"] = length if isinstance(length, (int, float)) else 0
                if category == "Image":
                    entry.update(width=data.get("/Width"), height=data.get("/Height"),
                                 bpc=data.get("/BitsPerComponent"), color_space=data.get("/ColorSpace"),
                                 smask="/SMask" in data, mask="/Mask" in data or data.get("/ImageMask", False))
            if category in ("ColorSpace", "DirectColorSpace"):
                color = data[0] if isinstance(data, list) and data else data
                entry["family"] = color if isinstance(color, str) else "unknown"
                entry["group"] = ("device" if color in ("/DeviceGray", "/DeviceRGB", "/DeviceCMYK")
                                  else "indexed" if color == "/Indexed" else "special")
            if category == "Font":
                entry["font"] = font_summary(value, objects)
            entries[key] = entry
        entry = entries[key]
        if page not in entry["pages"]:
            entry["pages"].append(page)
        if name and name not in entry["names"]:
            entry["names"].append(name)
        return entry

    def category_for(category, value):
        if category == "XObject":
            value = objects.get(value)
            return str(value.get("/Subtype", "/XObject")).lstrip("/") if isinstance(value, dict) else category
        return category

    def declare(resources, page, seen):
        resources = objects.get(resources)
        if not isinstance(resources, dict):
            return
        for category in CATEGORIES:
            group = objects.get(resources.get("/" + category, {}))
            if not isinstance(group, dict):
                continue
            for name, value in group.items():
                entry = add(category_for(category, value), value, page, name)
                if entry["id"] in seen:
                    continue
                seen.add(entry["id"])
                data = objects.get(value)
                if isinstance(data, dict):
                    if "/Resources" in data:
                        declare(data["/Resources"], page, seen)
                    if "/ColorSpace" in data:
                        add("ColorSpace", data["/ColorSpace"], page)
                    for mask in ("/SMask", "/Mask"):
                        mask_value = data.get(mask)
                        mask_data = objects.get(mask_value)
                        if isinstance(mask_data, dict) and mask_data.get("/Subtype") == "/Image":
                            child = add("Image", mask_value, page, mask)
                            child["mask_of"] = list(dict.fromkeys(child.get("mask_of", []) + [entry["id"]]))

    usage_keys = defaultdict(set)

    def usage(entry, row, page, unit, role):
        use = {"page": page, "key": row["key"], "stream": row["stream"], "index": row["index"],
               "operator": row["operator"], "ctm": row["ctm"], "role": role}
        if row.get("image"):
            image = row["image"]
            use["ppi"] = [pixels * 72 / (length * unit) if length else None
                          for pixels, length in zip([image["width"], image["height"]], image["axis_lengths"])]
        key=(page,use["key"])
        if key not in usage_keys[entry["id"]]:
            usage_keys[entry["id"]].add(key);entry["uses"].append(use)

    def used(rows, resources, page, unit, active_font=None):
        resources = objects.get(resources)
        if not isinstance(resources, dict):
            resources = {}
        saved_fonts = []
        for row in rows:
            op, names = row["operator"], row.get("names", [])
            source = {"page": page, "key": row["key"], "stream": row["stream"],
                      "index": row["index"], "operator": op}
            if op == "q":
                saved_fonts.append(active_font)
            elif op == "Q" and saved_fonts:
                active_font = saved_fonts.pop()
            category = {"Tf": "Font", "Do": "XObject", "gs": "ExtGState", "sh": "Shading",
                        "CS": "ColorSpace", "cs": "ColorSpace", "SCN": "Pattern", "scn": "Pattern",
                        "BDC": "Properties", "DP": "Properties"}.get(op)
            if category and names:
                name = names[-1] if category in ("Pattern", "Properties") else names[0]
                group = objects.get(resources.get("/" + category, {}))
                if isinstance(group, dict) and name in group:
                    value = group[name]
                    entry = add(category_for(category, value), value, page, name)
                    usage(entry, row, page, unit, "operator")
                    data = objects.get(value)
                    if category == "Font":
                        active_font = (entry, (row.get("numbers") or [0])[0], source)
                    elif category == "ExtGState" and isinstance(data, dict) and "/Font" in data:
                        font_array = objects.get(data["/Font"])
                        if isinstance(font_array, list) and len(font_array) == 2:
                            active_font = (add("Font", font_array[0], page), font_array[1], source)
                    if category == "XObject" and isinstance(data, dict):
                        for mask in ("/SMask", "/Mask"):
                            mv = data.get(mask)
                            if isinstance(objects.get(mv), dict) and objects.get(mv).get("/Subtype") == "/Image":
                                usage(add("Image", mv, page, mask), row, page, unit, mask)
                        if "/ColorSpace" in data:
                            usage(add("ColorSpace", data["/ColorSpace"], page), row, page, unit, "image")
            direct = {"g": "/DeviceGray", "G": "/DeviceGray", "rg": "/DeviceRGB", "RG": "/DeviceRGB",
                      "k": "/DeviceCMYK", "K": "/DeviceCMYK"}.get(op)
            if op in ("cs", "CS") and names and names[0] in ("/DeviceGray", "/DeviceRGB", "/DeviceCMYK"):
                direct = names[0]
            if direct:
                usage(add("DirectColorSpace", direct, page, direct), row, page, unit, "operator")
            if active_font and op in ("Tf", "Tj", "TJ", "'", '"'):
                entry, size, font_source = active_font
                row["font"] = {**entry["font"], "ref": entry["ref"], "resource_id": entry["id"], "size": size,
                               "source": font_source}
                if op != "Tf":
                    usage(entry, row, page, unit, "text")
            if row["children"]:
                target = objects.get(row.get("resource", {}).get("ref"))
                child_resources = target.get("/Resources", resources) if isinstance(target, dict) else resources
                used(row["children"], child_resources, page, unit, active_font)

    for page in pages:
        effective = {}
        for name in ("/Resources", "/MediaBox", "/CropBox", "/Rotate"):
            item = objects.inherited(page["ref"], name)
            if item:
                effective[name] = item
        page["effective"] = effective
        page["boxes"] = page_boxes(objects, page["ref"], page["user_unit"])
        resources = effective.get("/Resources", {}).get("value", {})
        declare(resources, page["number"], set())
        used(page["rows"], resources, page["number"], page["user_unit"])
    for entry in entries.values():
        entry["used_pages"] = sorted({use["page"] for use in entry["uses"]})
        entry["pages"].sort()
    return list(entries.values())


def image_details(source, objnum, generation, password=""):
    """Decode on demand. Stats describe raster channel values, not colorimetry."""
    from pypdf import PdfReader
    from pypdf.generic import IndirectObject
    from pypdf.generic._image_xobject import _xobj_to_image
    reader = PdfReader(source)
    if reader.is_encrypted:
        reader.decrypt(password)
    obj = reader.get_object(IndirectObject(objnum, generation, reader))
    if obj.get("/Subtype") != "/Image":
        raise ValueError("Not an Image XObject")
    # A large image is valid input. Decode on explicit request, subject to the
    # local runtime's allocations rather than an estimated four-channel quota.
    from PIL import Image
    from app.resource_consent import account
    account("image", int(obj.get("/Width", 0)) * int(obj.get("/Height", 0)) * 4)
    Image.MAX_IMAGE_PIXELS = None
    _, _, image = _xobj_to_image(obj)
    if image is None:
        raise ValueError("Image decoder returned no raster")
    image.load()
    extrema = image.getextrema()
    if len(extrema) == 2 and isinstance(extrema[0], (int, float)):
        extrema = [extrema]
    return {"mode": image.mode, "width": image.width, "height": image.height,
            "channels": [{"name": name, "min": lo, "max": hi, "difference": hi-lo}
                         for name, (lo, hi) in zip(image.getbands(), extrema)]}
