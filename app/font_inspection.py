"""Inspect embedded font programs with FontTools, in a disposable worker process."""
import json
import re
import sys
from io import BytesIO

from fontTools import agl, t1Lib
from fontTools.cffLib import CFFFontSet
from fontTools.ttLib import TTFont
from app.font_geometry import unicode_info, cff_layout, index_info, glyph_outline
from app.cid_truetype import cid_context, enrich_glyph
from app.cid_mapping import cid_details
from app.font_tounicode import inspect_tounicode
from app.unicode_metadata import characters
from app.font_layout import layout_tables
from pypdf import PdfReader
from pypdf.generic import IndirectObject, StreamObject


def instructions(charstring):
    charstring.decompile()
    lines, operands = [], []
    for token in charstring.program:
        if isinstance(token, str):
            lines.append(" ".join([*operands, token]))
            operands = []
        else:
            operands.append(str(token))
    if operands:
        lines.append(" ".join(operands))
    return lines


def plain(value):
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, bytes):
        return {"hex": value.hex()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if hasattr(value, "decompile") and hasattr(value, "program"):
        return {"Instructions": instructions(value)}
    raise ValueError(f"Unsupported font value: {type(value).__name__}")


def ps_string(value):
    # FontTools preserves PS literal escapes in FontInfo strings.
    def replace(match):
        token = match.group(1)
        if token[0] in "01234567":
            return chr(int(token, 8))
        return {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f",
                "\n": "", "\r": "", "\r\n": ""}.get(token, token)
    return re.sub(r"\\([0-7]{1,3}|\r\n|[\s\S])", replace, value)


def glyphs(charstrings):
    result = {}
    for name in sorted(charstrings.keys()):
        unicode_value = agl.toUnicode(name)
        result[name] = {
            "Unicode (glyph name)": " ".join(f"U+{ord(c):04X}" for c in unicode_value) or None,
            "Instructions": instructions(charstrings[name]),
        }
    return result


def mark_empty_charstrings(glyph_info, charstrings):
    """Recognize empty charstrings without evaluating components or subroutines."""
    for glyph in glyph_info:
        commands = charstrings[glyph['Name']]['Instructions']
        if all(command.split()[-1] in ('hsbw', 'sbw', 'endchar')
               and (not command.endswith('endchar') or len(command.split()) <= 2)
               for command in commands):
            glyph['empty_outline'] = True


def type1(data, *, include_empty=False):
    # PDF FontFile contains the decoded Type1 segments, without a PFB wrapper.
    # T1Font.parse uses FontTools' restricted PostScript parser, not Ghostscript.
    font = t1Lib.T1Font.__new__(t1Lib.T1Font)
    font.data = data
    font.encoding = "ascii"
    font.parse()
    source = font.font
    result = {}
    for key, value in source.items():
        if key == "CharStrings":
            result[key] = glyphs(value)
        else:
            result[key] = plain(value)
    info = result.get("FontInfo", {})
    for key, value in list(info.items()):
        if isinstance(value, str):
            info[key] = ps_string(value)
    if "isFixedPitch" in info:
        info["isFixedPitch"] = bool(info["isFixedPitch"])
    private = result.get("Private", {})
    for key in ("ForceBold", "RndStemUp"):
        if key in private:
            private[key] = bool(private[key])
    glyph_info = [{"GID": i, "Name": name, **unicode_info(name)} for i, name in enumerate(source["CharStrings"])]
    if include_empty:
        mark_empty_charstrings(glyph_info, result["CharStrings"])
    return {"format": "Type 1 (PostScript)", "font": result, "glyphs": glyph_info}


def cff_dictionary(dictionary, raw=None):
    result = {}
    # rawDict contains explicitly encoded entries. Subrs are decoded separately.
    for key in dictionary.rawDict:
        if key == "Subrs":
            result[key] = [plain(subr) for subr in dictionary.Subrs]
        elif key == "Private":
            result[key] = cff_dictionary(dictionary.Private, raw)
        else:
            result[key] = plain(getattr(dictionary, key))
    result["DICT (raw)"] = plain(dictionary.rawDict)
    if raw and "Subrs" in dictionary.rawDict:
        result["Local Subr INDEX"] = index_info(raw, dictionary.offset + dictionary.rawDict["Subrs"])[0]
        for item, entry in zip(result.get("Subrs", []), result["Local Subr INDEX"]["Entries"]):
            item["Storage"] = entry
    return result


def cff_fonts(cff, raw=None, *, include_empty=False):
    fonts = {}
    for name in cff.fontNames:
        top = cff[name]
        data = {}
        for key in top.rawDict:
            if key in ("CharStrings", "charset", "Private", "FDArray"):
                continue
            if key == "FDSelect":
                data[key] = list(top.FDSelect.gidArray)
            else:
                data[key] = plain(getattr(top, key))
        if hasattr(top, "Private"):
            data["Private"] = cff_dictionary(top.Private, raw)
        if hasattr(top, "FDArray"):
            data["FDArray"] = [cff_dictionary(fd, raw) for fd in top.FDArray]
        if hasattr(top, "Encoding") and "Encoding" not in data:
            data["Encoding"] = plain(top.Encoding)
        data["Top DICT (raw)"] = plain(top.rawDict)
        data["Charset"] = [{"GID": i, "Name": glyph, **unicode_info(glyph, getattr(top, "ROS", None))} for i, glyph in enumerate(top.charset)]
        if raw:
            offset = top.rawDict.get("charset", 0)
            data["Charset format"] = raw[offset] if isinstance(offset, int) and offset > 2 else f"Predefined {offset}"
            for key in ("CharStrings", "FDArray"):
                if key in top.rawDict:
                    data[key+" INDEX"] = index_info(raw, top.rawDict[key])[0]
            if "FDSelect" in top.rawDict:
                data["FDSelect format"] = raw[top.rawDict["FDSelect"]]
        data["CharStrings"] = glyphs(top.CharStrings)
        if include_empty:
            mark_empty_charstrings(data["Charset"], data["CharStrings"])
        entries=data.get("CharStrings INDEX", {}).get("Entries", [])
        for gid, glyph in enumerate(top.charset):
            if gid < len(entries):data["CharStrings"][glyph]["Storage"] = entries[gid]
        fonts[str(name)] = data
    return {**(cff_layout(raw) if raw else {}), "Fonts": fonts, "GlobalSubrs": [plain(subr) for subr in cff.GlobalSubrs]}


def inspect_font(source, objnum, generation, glyph=None, font_index=0, password="", cid=None, *, include_empty=False):
    reader = PdfReader(source)
    if reader.is_encrypted:
        reader.decrypt(password)
    stream = reader.get_object(IndirectObject(objnum, generation, reader))
    if not isinstance(stream, StreamObject) and stream.get("/Type") == "/Font":
        descendant = stream["/DescendantFonts"][0].get_object() if "/DescendantFonts" in stream else stream
        descriptor = descendant.get("/FontDescriptor")
        descriptor = descriptor.get_object() if descriptor else {}
        program = descriptor.get("/FontFile2", descriptor.get("/FontFile3", descriptor.get("/FontFile")))
        if program is None:
            if descendant.get('/Subtype') not in ('/CIDFontType0','/CIDFontType2'):
                raise ValueError('No embedded font program or CID context')
            info = descendant.get("/CIDSystemInfo")
            info = info.get_object() if info else {}
            ros = (str(info.get("/Registry", "")), str(info.get("/Ordering", "")), int(info.get("/Supplement", 0)))
            if glyph is not None:
                if glyph != "__cid__" or not isinstance(cid, int) or not 0 <= cid <= 65535:
                    raise ValueError("Specify a CID between 0 and 65535")
                result={"cid_only": True, "cid_details": cid_details(ros, cid)}
                from app.font_metrics import descriptor_metrics
                descriptor_metrics(result,descriptor)
                result['pdf_tounicode']=inspect_tounicode(stream,None,result,glyph)
                return result
            return {"format": "PDF CID font", "cid_only": True, "glyphs": [],
                    "font": {"BaseFont": str(descendant.get("/BaseFont", "")),
                             "ROS": list(ros), "Embedded": False}}
        if not isinstance(program, IndirectObject):
            raise ValueError("Expected an indirect embedded font stream")
        result = inspect_font(source, program.idnum, program.generation, glyph, font_index, password,
                              include_empty=include_empty)
        if descendant.get('/Subtype') == '/CIDFontType2':
            with TTFont(BytesIO(program.get_object().get_data()), fontNumber=font_index) as tt:
                names = tt.getGlyphOrder()
            ros, reverse, origin = cid_context(descendant, len(names))
            if glyph is None:
                for entry in result.get("glyphs", []):entry['cids'] = reverse.get(entry['GID'], [])
                result['font']['PDF CIDSystemInfo'] = dict(zip(('Registry','Ordering','Supplement'), ros))
                result['font']['PDF CIDToGIDMap'] = origin
            else:
                gid = names.index(glyph)
                enrich_glyph(result, ros, reverse, origin, gid)
                if cid is not None:
                    if cid not in reverse.get(gid, []):raise ValueError("CID does not map to the selected glyph")
                    result['cid_details'] = cid_details(ros, cid)
        if glyph is not None:
            from app.font_metrics import descriptor_metrics
            descriptor_metrics(result,descriptor)
            result['pdf_tounicode']=inspect_tounicode(stream,program.get_object(),result,glyph)
        return result
    if not isinstance(stream, StreamObject):
        raise ValueError("Font program must be a stream")
    data = stream.get_data()
    subtype = stream.get("/Subtype")
    if glyph is not None:
        result=glyph_outline(data, "Length1" if "/Length1" in stream and "/Length2" in stream else subtype, glyph, font_index)
        result['unicode_characters']=characters(result.get('character',''))
        result['pdf_tounicode']={'status':'no_context','mappings':[]}
        return result
    if ("/Length1" in stream and "/Length2" in stream) or data.startswith(b"%!PS-AdobeFont"):
        return type1(data, include_empty=include_empty)
    if subtype in ("/Type1C", "/CIDFontType0C"):
        cff = CFFFontSet()
        cff.decompile(BytesIO(data), None)
        return {"format": "CFF", "font": cff_fonts(cff, data, include_empty=include_empty)}
    if subtype == "/OpenType" or data[:4] in (b"\x00\x01\x00\x00", b"OTTO", b"true", b"ttcf"):
        with TTFont(BytesIO(data), fontNumber=0) as font:
            result = {
                "Tables": {tag: {"Length": entry.length, "Checksum": entry.checkSum}
                           for tag, entry in font.reader.tables.items()},
                "GlyphOrder": font.getGlyphOrder(),
            }
            result.update(layout_tables(font))
            if "name" in font:
                result["Names"] = [
                    {"nameID": n.nameID, "platformID": n.platformID, "encodingID": n.platEncID,
                     "languageID": n.langID, "value": n.toUnicode()} for n in font["name"].names]
            cmap = {}
            if "cmap" in font:
                cmap = font.getBestCmap() or {}
                result["CMap"] = {f"U+{code:04X}": name for code, name in cmap.items()}
            # Fonts can contain visible color/bitmap glyphs without a base outline.
            include_empty = include_empty and not any(tag in font for tag in ('SVG ', 'COLR', 'CBDT', 'EBDT', 'bdat', 'sbix'))
            for tag in ("CFF ", "CFF2"):
                if tag in font:
                    result[tag] = cff_fonts(font[tag].cff, include_empty=include_empty)
            glyph_info = [{"GID": i, "Name": name, **unicode_info(name)} for i, name in enumerate(font.getGlyphOrder())]
            if include_empty:
                if 'loca' in font and 'glyf' in font:
                    offsets = font['loca'].locations
                    data = font.reader['glyf']
                    for entry, start, end in zip(glyph_info, offsets, offsets[1:]):
                        if start == end or (end - start >= 10 and data[start:start+2] == b'\0\0'):
                            entry['empty_outline'] = True
                for tag in ('CFF ', 'CFF2'):
                    fonts = result.get(tag, {}).get('Fonts', {})
                    if fonts:
                        charstrings = next(iter(fonts.values()))['CharStrings']
                        mark_empty_charstrings(glyph_info, charstrings)
            by_name = {g["Name"]: g for g in glyph_info}
            for code, name in cmap.items():
                g = by_name[name]
                if g["unicode_source"] != "OpenType cmap":
                    g.update(unicode="", character="", unicode_source="OpenType cmap")
                g["unicode"] = (g["unicode"]+f" U+{code:04X}").strip()
                g["character"] += chr(code)
            return {"format": "OpenType / TrueType", "font": result, "glyphs": glyph_info}
    raise ValueError(f"Unsupported embedded font format: {subtype or 'unknown'}")
