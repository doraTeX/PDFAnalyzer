"""堅牢性テスト用の合成PDFを生成する（WASM版の堅牢性・XSS・資源消費の検証用）。

いずれもテスト対象アプリにローカルで読み込ませるためだけのファイル。外部へは送らない。
使い方: python3 scripts/generate-robustness-fixtures.py 出力ディレクトリ
"""
import sys
import zlib
from pathlib import Path


def build(objects, root=1, info=None):
    """objects: 1始まりの番号順のbytes本体のリスト。最小限のxref付きPDFを返す。"""
    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for o in offsets:
        out += f"{o:010d} 00000 n \n".encode()
    trailer = f"trailer\n<< /Size {len(objects) + 1} /Root {root} 0 R".encode()
    if info:
        trailer += f" /Info {info} 0 R".encode()
    out += trailer + b" >>\nstartxref\n" + str(xref).encode() + b"\n%%EOF\n"
    return bytes(out)


def stream(data, extra=b"", compress=True):
    body = zlib.compress(data, 9) if compress else data
    filt = b" /Filter /FlateDecode" if compress else b""
    return b"<< /Length " + str(len(body)).encode() + filt + extra + b" >>\nstream\n" + body + b"\nendstream"


def flate_zeros(size, chunk=b" "):
    """size バイトの繰り返しを、メモリに全量を持たずに圧縮する。"""
    c = zlib.compressobj(9)
    block = chunk * (1 << 20)
    parts = []
    left = size
    while left > 0:
        n = min(left, len(block))
        parts.append(c.compress(block[:n]))
        left -= n
    parts.append(c.flush())
    return b"".join(parts)


def single_page(content_obj_body, resources=b"<< >>", extra_objects=()):
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources " + resources + b" >>",
        content_obj_body,
    ]
    objs.extend(extra_objects)
    return objs


def main(outdir):
    out = Path(outdir)
    out.mkdir(parents=True, exist_ok=True)

    # 1) 単一ストリームの展開爆弾（1 GiB の空白に展開）
    body = flate_zeros(1 << 30)
    objs = single_page(b"<< /Length " + str(len(body)).encode() + b" /Filter /FlateDecode >>\nstream\n" + body + b"\nendstream")
    (out / "bomb-1gib-content.pdf").write_bytes(build(objs))

    # 2) 多数ストリーム: 各70MB（pypdfの75MB上限の直下）×40ページ
    per = 70_000_000
    comp = flate_zeros(per)
    n = 40
    kids = " ".join(f"{3 + 2 * i} 0 R" for i in range(n))
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode()]
    for i in range(n):
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents {4 + 2 * i} 0 R >>".encode())
        objs.append(b"<< /Length " + str(len(comp)).encode() + b" /Filter /FlateDecode >>\nstream\n" + comp + b"\nendstream")
    (out / "bomb-40x70mb.pdf").write_bytes(build(objs))

    # 3) 描画命令数: 上限(2,000,000)直下と超過
    for label, count in (("ops-0.5m", 500_000), ("ops-1.0m", 1_000_000), ("ops-1.9m", 1_900_000), ("ops-2.1m", 2_100_000)):
        data = b"0 0 m\n" * count
        (out / f"{label}.pdf").write_bytes(build(single_page(stream(data))))

    # Standalone stream for the consent/retry path (not rendered by the page).
    data = flate_zeros(70_000_000, b"\x00")
    objs = single_page(stream(b"0 0 m 100 100 l S"), extra_objects=[b"<< /Length " + str(len(data)).encode() + b" /Filter /FlateDecode >>\nstream\n" + data + b"\nendstream"])
    objs[0] = b"<< /Type /Catalog /Pages 2 0 R /Extra 5 0 R >>"
    (out / "standalone-stream-70mb.pdf").write_bytes(build(objs))

    # 4) 深い入れ子（配列 20000 段）
    depth = 20000
    nested = b"[" * depth + b"1" + b"]" * depth
    objs = single_page(stream(b"0 0 m 1 1 l S"), extra_objects=[b"<< /Deep " + nested + b" >>"])
    objs[0] = b"<< /Type /Catalog /Pages 2 0 R /Extra 5 0 R >>"
    (out / "deep-nesting.pdf").write_bytes(build(objs))

    # 5) ページ数 5000
    n = 5000
    kids = " ".join(f"{4 + i} 0 R" for i in range(n))
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode(), stream(b"0 0 m 100 100 l S")]
    for i in range(n):
        objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 3 0 R >>")
    (out / "pages-5000.pdf").write_bytes(build(objs))

    # 6) XSS 試験: 文書情報・フォント名・特色名・出力インテント・URI・名前に HTML/スクリプト断片
    payload = "<img src=x onerror=window.__xss=(window.__xss||0)+1>"
    def pdfstr(s):
        return b"(" + s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)").encode("latin-1") + b")"
    def pdfname(s):
        return b"/" + "".join(c if c.isalnum() else f"#{ord(c):02X}" for c in s).encode()
    content = b"BT " + pdfname("F" + payload) + b" 12 Tf 10 100 Td (Hello) Tj ET /CS0 cs 1 sc 0 0 50 50 re f"
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier " + pdfstr(payload) + b" /Info " + pdfstr(payload) + b" >>] /Names << /Dests << /Names [" + pdfstr(payload) + b" [3 0 R /Fit]] >> >> >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Annots [6 0 R 7 0 R] /Resources << /Font << " + pdfname("F" + payload) + b" 5 0 R >> /ColorSpace << /CS0 [/Separation " + pdfname(payload) + b" /DeviceCMYK 8 0 R] >> >> >>",
        stream(content),
        b"<< /Type /Font /Subtype /Type1 /BaseFont " + pdfname(payload) + b" >>",
        b"<< /Type /Annot /Subtype /Link /Rect [0 0 50 50] /A << /S /URI /URI (javascript:window.__xss=99) >> >>",
        b"<< /Type /Annot /Subtype /Text /Rect [60 60 80 80] /Contents " + pdfstr(payload) + b" /T " + pdfstr(payload) + b" >>",
        b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        b"<< /Title " + pdfstr(payload) + b" /Author " + pdfstr("</script><script>window.__xss=7</script>") + b" /Subject " + pdfstr("{{constructor.constructor('window.__xss=8')()}}") + b" >>",
    ]
    (out / "xss-probe.pdf").write_bytes(build(objs, info=9))

    # 7) フォント展開: FontFile2 が 70MB に展開されるTrueType（16MiB上限の手前で展開が起きるか）
    ff = flate_zeros(70_000_000, b"\x00")
    objs = single_page(
        stream(b"BT /F1 12 Tf 10 100 Td <0001> Tj ET"),
        resources=b"<< /Font << /F1 5 0 R >> >>",
        extra_objects=[
            b"<< /Type /Font /Subtype /Type0 /BaseFont /Bomb /Encoding /Identity-H /DescendantFonts [6 0 R] >>",
            b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Bomb /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /CIDToGIDMap /Identity >>",
            b"<< /Type /FontDescriptor /FontName /Bomb /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 8 0 R >>",
            b"<< /Length " + str(len(ff)).encode() + b" /Filter /FlateDecode >>\nstream\n" + ff + b"\nendstream",
        ],
    )
    (out / "font-bomb-70mb.pdf").write_bytes(build(objs))

    # 8) DeviceCMYK の塗り（描画色をサーバー版と比較する用）
    (out / "cmyk.pdf").write_bytes(build(single_page(stream(b"0.1 0.7 0.2 0.05 k 10 10 150 150 re f"))))

    # 9) 壊れたPDF（xrefなし・途中で切断）
    good = build(single_page(stream(b"0 0 m 1 1 l S")))
    (out / "truncated.pdf").write_bytes(good[: len(good) // 2])

    # 正常系: 文書全体で旧5万命令を超える本文（各ページ440命令）。
    for n in (167, 416):
        kids = ' '.join(f'{4+2*i} 0 R' for i in range(n))
        objs = [b'<< /Type /Catalog /Pages 2 0 R >>',
                f'<< /Type /Pages /Count {n} /Kids [{kids}] >>'.encode(),
                b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
        for i in range(n):
            objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents {5+2*i} 0 R >>'.encode())
            data = b'BT /F1 9 Tf 20 780 Td ' + b'(Readable text) Tj 0 -1 Td ' * 218 + b'ET'
            objs.append(stream(data))
        (out / f'normal-{n}.pdf').write_bytes(build(objs))
    # 可逆圧縮RGB。単体24.9 MiB、複数合計65.9 MiBでも初回全展開しない。
    for label, width, height, count in [('a4',2480,3508,1), ('photos',1600,1200,12)]:
        pages = (count+1)//2
        kids = ' '.join(f'{3+2*i} 0 R' for i in range(pages))
        objs = [b'<< /Type /Catalog /Pages 2 0 R >>', f'<< /Type /Pages /Count {pages} /Kids [{kids}] >>'.encode()]
        first_image = 3+2*pages
        for i in range(pages):
            indices = range(i*2,min(count,i*2+2))
            resources = ' '.join(f'/I{j} {first_image+j} 0 R' for j in indices)
            objs.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << {resources} >> >> /Contents {4+2*i} 0 R >>'.encode())
            objs.append(stream(' '.join(f'q 200 0 0 300 {20+(j%2)*260} 40 cm /I{j} Do Q' for j in indices).encode()))
        for i in range(count):
            row = bytes(v for x in range(width) for v in (x%256, i*19%256, (x//8)%256))
            objs.append(stream(row*height, f' /Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceRGB /BitsPerComponent 8'.encode()))
        (out / f'normal-{label}.pdf').write_bytes(build(objs))

    (out / 'raw-stream-limit.pdf').write_bytes(build(single_page(stream(b' ' * (17 * 1024 * 1024), compress=False))))

    # 個別展開は上限内だが合計64 MiBを超える場合と、オブジェクト数超過。
    comp = flate_zeros(14 * 1024 * 1024)
    body = b'<< /Filter /FlateDecode /Length ' + str(len(comp)).encode() + b' >>\nstream\n' + comp + b'\nendstream'
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Count 5 /Kids [3 0 R 5 0 R 7 0 R 9 0 R 11 0 R] >>']
    for i in range(5):
        objs += [f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents {4+2*i} 0 R >>'.encode(), body]
    (out / 'total-stream-limit.pdf').write_bytes(build(objs))
    (out / 'object-limit.pdf').write_bytes(build(single_page(stream(b'q Q'), extra_objects=[b'<< >>']*20001)))

    # 64 Mi画素、展開192 MiB。PDF.jsの寸法検査で展開前に省略させる。
    data = flate_zeros(8192 * 8192 * 3, b"\x00")
    image = b"<< /Type /XObject /Subtype /Image /Width 8192 /Height 8192 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"\nendstream"
    (out / 'render-image-limit.pdf').write_bytes(build(single_page(stream(b'q 100 0 0 100 0 0 cm /I Do Q 1 0 0 rg 110 110 40 40 re f'), resources=b'<< /XObject << /I 5 0 R >> >>', extra_objects=[image])))

    # Multiple pages: warning in second stream, third remains unparsed.
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 7 0 R] >>']
    for i in range(3):
        objects += [f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents {4+2*i} 0 R >>'.encode(), stream(b'0 g\n'*110000)]
    (out / 'distributed-commands.pdf').write_bytes(build(objects))

    for p in sorted(out.glob("*.pdf")):
        print(f"{p.name}\t{p.stat().st_size}")


if __name__ == "__main__":
    main(sys.argv[1])


def big_stream(outdir):
    """カタログから参照される 60MB（展開後）の独立ストリーム。ストリーム表示の負荷と中断の検証用。"""
    out = Path(outdir)
    data = flate_zeros(60_000_000, b"\x00")
    objs = single_page(stream(b"0 0 m 100 100 l S"), extra_objects=[b"<< /Length " + str(len(data)).encode() + b" /Filter /FlateDecode /Type /Audit >>\nstream\n" + data + b"\nendstream"])
    objs[0] = b"<< /Type /Catalog /Pages 2 0 R /Extra 5 0 R >>"
    (out / "big-stream-60mb.pdf").write_bytes(build(objs))


if __name__ == "__main__" and len(sys.argv) > 2 and sys.argv[2] == "big":
    big_stream(sys.argv[1])
