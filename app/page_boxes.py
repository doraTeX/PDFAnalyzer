"""ISO 32000-1 Table 30 page boundaries in physical bp (1/72 inch)."""
import math

NAMES = ("MediaBox", "CropBox", "BleedBox", "TrimBox", "ArtBox")

def page_boxes(objects, page_ref, user_unit=1):
    page = objects.get(page_ref)
    result = {}
    for name in NAMES:
        entry = objects.inherited(page_ref, "/" + name) if name in ("MediaBox", "CropBox") else (
            {"value": page["/" + name], "from": page_ref} if "/" + name in page else None)
        value = objects.get(entry["value"]) if entry else None
        try:
            rect = [float(objects.get(v)) for v in value]
            if len(rect) != 4 or not all(math.isfinite(v) for v in rect):
                raise ValueError()
            rect = [min(rect[0], rect[2]), min(rect[1], rect[3]),
                    max(rect[0], rect[2]), max(rect[1], rect[3])]
            if rect[0] == rect[2] or rect[1] == rect[3]:
                raise ValueError()
        except (TypeError, ValueError, OverflowError):
            fallback = "MediaBox" if name == "CropBox" else "CropBox"
            rect = result.get(fallback, {}).get("rect")
            source = "invalid" if entry else "default"
        else:
            fallback = None
            source = "explicit" if entry["from"] == page_ref else "inherited"
        width = (rect[2] - rect[0]) * user_unit if rect else None
        height = (rect[3] - rect[1]) * user_unit if rect else None
        result[name] = {"rect": rect, "source": source, "from": entry["from"] if entry else None,
                        "fallback": fallback, "size_bp": [width, height] if rect else None,
                        "size_mm": [width * 25.4 / 72, height * 25.4 / 72] if rect else None}
    return result
