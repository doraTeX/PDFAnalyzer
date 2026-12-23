"""Provenance experiment: tag paint operations in a disposable PDF copy.

Tags survive PDF.js evaluation, including expanded Form XObjects. They identify
the original stream + operation, not a guessed renderer operation index.
"""
from collections import defaultdict
from io import BytesIO
from pathlib import Path
import json
import math
import subprocess
import uuid

from pypdf import PdfReader, PdfWriter
from pypdf.generic import _base as pdf_numeric
from pypdf.generic import _data_structures as pdf_content
from app.settings import MAX_PAGES, MAX_OPERATIONS, ANALYSIS_TIMEOUT_SECONDS
from pypdf.generic import (
    ArrayObject, FloatObject, ByteStringObject, DictionaryObject, ContentStream, DecodedStreamObject, IndirectObject, NameObject,
)

PAINT = {b"S", b"s", b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*",
         b"Tj", b"TJ", b"'", b'"', b"Do", b"sh", b"INLINE IMAGE"}
IDENTITY = [1, 0, 0, 1, 0, 0]


class AnalysisError(ValueError):
    """A language-independent, user-facing diagnostic code."""

    def __init__(self, code, **values):
        super().__init__(code)
        self.values = values


def matrix_multiply(a, b):
    """a ∘ b, column-vector PDF convention."""
    return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
            a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
            a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]]


def reference(obj):
    ref = obj if isinstance(obj, IndirectObject) else getattr(obj, "indirect_reference", None)
    return f"{ref.idnum} {ref.generation} R" if ref else "direct"


def operation_text(operands, operator):
    if operator == b"INLINE IMAGE":
        return f"BI … ID [{len(operands['data'])} bytes] EI"
    def display(value):
        if isinstance(value, ByteStringObject):
            # PDF literal syntax preserves bytes; this is not Unicode text extraction.
            escapes = {40: r"\(", 41: r"\)", 92: r"\\",
                       10: r"\n", 13: r"\r", 9: r"\t", 8: r"\b", 12: r"\f"}
            return "(" + "".join(escapes.get(byte, chr(byte) if 32 <= byte <= 126
                                               else f"\\{byte:03o}") for byte in value) + ")"
        if isinstance(value, ArrayObject):
            return "[ " + " ".join(display(item) for item in value) + " ]"
        if isinstance(value, DictionaryObject):
            return "<< " + " ".join(display(k)+" "+display(v) for k,v in value.items()) + " >>"
        if isinstance(value,FloatObject):return repr(float(value))
        out = BytesIO()
        value.write_to_stream(out)
        return out.getvalue().decode("latin-1")
    return " ".join([*(display(value) for value in operands), operator.decode("ascii")])


class SourceContentStream(ContentStream):
    """Record operation byte boundaries using pypdf's own content parser."""
    def __init__(self, stream, pdf, forced_encoding=None):
        self.spans = []
        super().__init__(stream, pdf, forced_encoding=forced_encoding)

    def _parse_content_stream(self, stream):
        self.spans.clear()
        owner = self
        class Operations(list):
            def append(self, operation):
                # 巨大な命令配列を構築する前に止める（ブラウザのプロセス共有に備える）。
                if MAX_OPERATIONS and len(self) >= MAX_OPERATIONS:
                    raise AnalysisError("operationLimit", limit=MAX_OPERATIONS)
                from app.resource_consent import account
                account("operations", streamCommands=len(self)+1, consumedBytes=stream.tell(), streamBytes=len(owner._data))
                start = owner.spans[-1][1] if owner.spans else 0
                owner.spans.append((start, stream.tell()))
                super().append(operation)
        self._operations = Operations()
        # pypdf 7 parses simple tokens by offset without updating the stream.
        # Keep the cursor in step so consent estimates and trace spans use the
        # same byte boundaries as the parser. Each PDF has its own Python worker.
        simple_token = pdf_content._CONTENT_STREAM_SIMPLE_TOKEN

        class CursorTrackingPattern:
            def match(self, data, position):
                match = simple_token.match(data, position)
                if match is not None:
                    stream.seek(match.end())
                return match

        pdf_content._CONTENT_STREAM_SIMPLE_TOKEN = CursorTrackingPattern()
        try:
            super()._parse_content_stream(stream)
        finally:
            pdf_content._CONTENT_STREAM_SIMPLE_TOKEN = simple_token


def prepare(source: Path, destination: Path, progress=None, password="", qpdf_result=None):
    # pypdf defaults to roughly 9 significant digits when writing floats.
    # Rewriting CTMs, coordinates and dictionaries at that precision can change
    # rasterization. Keep enough digits to round-trip the parsed binary64 value.
    # Analysis runs in its own worker process; this also covers cloned dictionaries.
    pdf_numeric.FLOAT_WRITE_PRECISION = 17
    progress = progress or (lambda *args: None)
    progress("structure")
    # qpdf does not rewrite the source or renumber its objects.
    check = qpdf_result if qpdf_result is not None else subprocess.run(
        ["qpdf", "--password-file=-", str(source), "--json=2", "--json-key=qpdf", "--json-stream-data=none"],
        input=password.encode(), capture_output=True, timeout=ANALYSIS_TIMEOUT_SECONDS or None,
    )
    if check.returncode not in (0, 3):
        raise ValueError(check.stderr.decode(errors="replace").replace(str(source.parent),"<document>")[:2000])
    structure = json.loads(check.stdout)
    from app.resource_consent import inventory_content_streams, begin_content_stream
    inventory_content_streams(structure)
    from app.document_metadata import decode_info
    structure["decoded_info"] = decode_info(structure)
    progress("pages")
    reader = PdfReader(source)
    if reader.is_encrypted:
        if not reader.decrypt(password):
            raise AnalysisError("incorrectPassword")
    writer = PdfWriter(reader, incremental=True)
    prefix = "PSI" + uuid.uuid4().hex
    sources = {}
    streams = {}
    pages = []
    warnings = [check.stderr.decode(errors="replace").replace(str(source.parent),"<document>")] if check.stderr else []
    count = 0
    occurrences = 0

    def read_stream(stream):
        nonlocal count
        obj = stream.get_object()
        key = reference(obj)
        if key == "direct":
            raise AnalysisError("directStream")
        if key in streams:
            return streams[key]
        begin_content_stream(key)
        content = SourceContentStream(obj, reader, forced_encoding="bytes")
        entries = []
        for index, (operands, operator) in enumerate(content.operations):
            count += 1
            if MAX_OPERATIONS and count > MAX_OPERATIONS:
                raise AnalysisError("operationLimit", limit=MAX_OPERATIONS)
            sid = f"s{count}"
            start,end=content.spans[index]
            raw=obj.get_data()[start:end].strip()
            has_strings=operator in (b"TJ",b"Tj",b"'",b'"',b"INLINE IMAGE")
            info = {"id": sid, "stream": key, "index": index,
                    "operator": operator.decode(), "text": operation_text(operands, operator) if has_strings else raw.decode("latin-1"),
                    "byte_start":start,"byte_end":end,
                    "paint": operator in PAINT,
                    "numbers": [float(v) for v in operands if isinstance(v, (int, float))] if isinstance(operands, list) else [],
                    "names": [str(v) for v in operands if isinstance(v, NameObject)] if isinstance(operands, list) else []}
            sources[sid] = info
            entries.append((info, operands, operator))
        streams[key] = (obj, content, entries)
        return streams[key]

    def walk(stream, resources, path, counts, ctm, stack, depth, ancestry):
        nonlocal occurrences
        if hasattr(resources, "get_object"):
            resources = resources.get_object()
        _, _, entries = read_stream(stream)
        rows = []
        for info, operands, operator in entries:
            from app.resource_consent import account
            account("occurrences")
            occurrences += 1
            if MAX_OPERATIONS and occurrences > MAX_OPERATIONS:
                raise AnalysisError("expansionLimit", limit=MAX_OPERATIONS)
            base = f"{path}/{info['id']}"
            counts[base] += 1
            key = f"{base}:{counts[base]}"
            row = {**info, "key": key, "depth": depth, "children": []}
            row["ctm"]=ctm.copy()
            try:
                if operator == b"q":
                    stack.append(ctm.copy())
                elif operator == b"Q":
                    if stack:
                        ctm = stack.pop()
                    else:
                        warnings.append({"code":"unmatchedQ","values":{"stream":info["stream"],"index":info["index"]}})
                elif operator == b"cm":
                    ctm = matrix_multiply(ctm, [float(v) for v in operands])
                row["ctm"] = ctm.copy()
                if operator == b"Do" and operands:
                    xobjects = resources.get("/XObject", {})
                    if hasattr(xobjects, "get_object"):
                        xobjects = xobjects.get_object()
                    xobj = xobjects.get(operands[0])
                    if xobj is not None:
                        target = xobj.get_object()
                        row["resource"] = {"name": str(operands[0]), "ref": reference(xobj),
                                           "subtype": str(target.get("/Subtype"))}
                        if target.get("/Subtype") == "/Form":
                            ref = reference(xobj)
                            if ref in ancestry or depth >= 24:
                                raise AnalysisError("formLimit")
                            else:
                                form_ctm = matrix_multiply(ctm, [float(v) for v in (target.get("/Matrix", IDENTITY).get_object() if hasattr(target.get("/Matrix", IDENTITY), "get_object") else target.get("/Matrix", IDENTITY))])
                                row["children"], _ = walk(
                                    xobj, target.get("/Resources", resources), key, counts,
                                    form_ctm, [], depth + 1, ancestry | {ref},
                                )
                        elif target.get("/Subtype") == "/Image":
                            width, height = int(target["/Width"]), int(target["/Height"])
                            account("image", width * height * 4, ref=reference(xobj) if reference(xobj) != "direct" else id(target))
                            row["image"] = {"width": width, "height": height,
                                            "axis_lengths": [math.hypot(ctm[0], ctm[1]), math.hypot(ctm[2], ctm[3])]}
            except AnalysisError:
                raise
            except (ValueError,TypeError,IndexError,KeyError,AttributeError) as exc:
                row["error"]="invalidOperation"
                warnings.append({"code":"invalidOperation","values":{"stream":info["stream"],"index":info["index"],"operator":info["operator"]}})
            rows.append(row)
        return rows, ctm

    if MAX_PAGES and len(reader.pages) > MAX_PAGES:
        raise AnalysisError("pageLimit", limit=MAX_PAGES)
    total_pages = len(reader.pages)
    progress("commands", 0, total_pages)
    for page_index, page in enumerate(reader.pages):
        from app.resource_consent import start_page
        start_page(page_index + 1)
        rows = []
        contents = page.get("/Contents")
        if contents is not None:
            contents = contents.get_object()
            parts = contents if isinstance(contents, ArrayObject) else [contents]
            ctm, stack, counts = IDENTITY.copy(), [], defaultdict(int)
            for part in parts:
                part_rows, ctm = walk(part, page.get("/Resources", {}), f"p{page_index+1}", counts,
                                      ctm, stack, 0, set())
                rows.extend(part_rows)
        pages.append({"number": page_index+1, "ref": reference(page), "rows": rows,
                      "user_unit": float(page.get("/UserUnit", 1))})

        progress("commands", page_index + 1, total_pages)

    progress("instrument", 0, len(streams))
    # Append only changed streams as an incremental revision. Preserve the
    # original bytes and object identities of fonts, dictionaries and resources.
    for stream_index, (obj, content, entries) in enumerate(streams.values()):
        original_data = obj.get_data()
        parts = []
        for (info, operands, operator), (start, end) in zip(entries, content.spans, strict=True):
            if info["paint"]:
                parts.append(f"\n/{prefix}_{info['id']} BMC\n".encode("ascii"))
            parts.append(original_data[start:end])
            if info["paint"]:
                parts.append(b"\nEMC\n")
        parts.append(original_data[content.spans[-1][1] if content.spans else 0:])
        replacement = DecodedStreamObject()
        replacement.update({k: v for k, v in obj.items()
                            if k not in ("/Length", "/Filter", "/DecodeParms")})
        replacement.set_data(b"".join(parts))
        replacement = replacement.flate_encode()
        ref = obj.indirect_reference
        replacement.indirect_reference = IndirectObject(ref.idnum, ref.generation, writer)
        writer._objects[ref.idnum-1] = replacement
        progress("instrument", stream_index + 1, len(streams))
    progress("write")
    if reader.is_encrypted:
        # Full cleartext trace copy; original bytes and original object references
        # remain the basis for the structure graph and all lazy inspection APIs.
        writer.incremental = False
        writer._encryption = None
        writer._encrypt_entry = None
    writer.write(destination)
    from app.inspection import inventory
    progress("resources")
    resources = inventory(structure, pages)
    from app.print_checks import print_checks
    from app.print_glyphs import missing_glyphs
    operations = {(info["stream"], info["index"]): (operands, operator)
                  for _, _, entries in streams.values() for info, operands, operator in entries}
    glyphs = missing_glyphs(reader, pages, operations)
    checks = print_checks(structure, pages, resources, glyphs)
    return {"print_checks": checks, "prefix": prefix, "pages": pages, "sources": sources, "resources": resources,
            "warnings": list({json.dumps(w,sort_keys=True):w for w in warnings}.values()), "structure": structure,
            "limitations": [{"code":code} for code in ("quantizedBounds","coverage","unsupportedPdf")]}
