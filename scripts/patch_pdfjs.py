"""Keep source/trace rendering comparable despite inserted marked-content tags.

PDF.js QueueOptimizer batches adjacent text/image operations. Inserted BMC/EMC
boundaries change batching and can change antialiasing. Use NullOptimizer for
both PDFs; retain the strict zero-pixel-difference check. Fail closed on upgrades.
"""
import sys
from pathlib import Path

path = Path(sys.argv[1])
source = path.read_text()
needle = 'streamSink && !(intent & RenderingIntentFlag.OPLIST) ? new QueueOptimizer(this) : new NullOptimizer(this)'
if source.count(needle) != 1:
    raise SystemExit('PDF.js optimizer patch no longer matches; review the pinned version')
source = source.replace(needle, 'new NullOptimizer(this)')

# ICC用の2資産は全文書共通で先に取得する。文書に依存するURLを発生させない。
source = "const browserIccData = await (await fetch('/icc-data.json')).json();\nconst iccBytes = key => Uint8Array.from(atob(browserIccData[key]), c => c.charCodeAt(0));\n" + source
for before, after in [
    ('if (!useWorkerFetch) {\n      this.#useWasm = false;\n      return;\n    }', ''),
    ('fetchSync(`${this.#wasmUrl}qcms_bg.wasm`)', "iccBytes('wasm')"),
    ('new Uint8Array(fetchSync(`${CmykICCBasedCS.#iccUrl}CGATS001Compat-v2-micro.icc`))', "iccBytes('profile')"),
]:
    if source.count(before) != 1:
        raise SystemExit('PDF.js ICC patch no longer matches; review pinned version')
    source = source.replace(before, after)
# 画像を省略したページをUIに通知し、白紙同士の一致を完全描画と誤認させない。
needle = 'const msg = "Image exceeded maximum allowed size and was removed.";'
if source.count(needle) != 1:
    raise SystemExit('PDF.js image limit patch no longer matches; review pinned version')
source = source.replace(needle, needle + '\n      this.handler.send("ImageSizeLimit", {pageIndex: this.pageIndex});')
# Large stencil images are reduced from packed bits, before RGBA allocation.
needle = '      if (ImageResizer.needsToBeResized(width, height)) {\n        const data = new Uint8ClampedArray(width * height * 4);\n        convertBlackAndWhiteToRGBA({\n          src: imgArray,\n          dest: data,\n          width,\n          height,\n          nonBlackColor: 0,\n          inverseDecode\n        });\n        return ImageResizer.createImage({\n          kind: ImageKind.RGBA_32BPP,\n          data,\n          width,\n          height,\n          interpolate\n        });\n      }\n'
replacement = """      if (ImageResizer.needsToBeResized(width, height)) {
        const preview = maskPreview(imgArray, width, height, inverseDecode,
          ImageResizer.MAX_AREA, ImageResizer.MAX_DIM);
        const canvas = new OffscreenCanvas(preview.width, preview.height);
        canvas.getContext("2d").putImageData(new ImageData(preview.data, preview.width, preview.height), 0, 0);
        return {data:null, width:preview.width, height:preview.height, interpolate,
          bitmap:canvas.transferToImageBitmap(), previewReduced:true};
      }
"""
if source.count(needle) != 1:
    raise SystemExit('PDF.js stencil preview patch no longer matches; review pinned version')
source = source.replace(needle, replacement)
source = 'import {maskPreview} from "/static/mask-preview.js";\n' + source
needle = '      if (imgData.isSingleOpaquePixel) {'
if source.count(needle) != 1:
    raise SystemExit('PDF.js stencil notification patch no longer matches')
source = source.replace(needle, '      if (imgData.previewReduced) this.handler.send("ImagePreviewReduced", {pageIndex:this.pageIndex});\n' + needle)
path.write_text(source)
main_path = path.with_name('pdf.mjs')
main = main_path.read_text()
needle = '    messageHandler.on("StartRenderPage", data => {'
if main.count(needle) != 1:
    raise SystemExit('PDF.js image notification patch no longer matches; review pinned version')
main = main.replace(needle, '''    messageHandler.on("ImagePreviewReduced", data => {
      if (!this.destroyed) loadingTask.onImagePreviewReduced?.(data);
    });
    messageHandler.on("ImageSizeLimit", data => {
      if (!this.destroyed) loadingTask.onImageSizeLimit?.(data);
    });
''' + needle)
main_path.write_text(main)

# Apache-2.0の変更通知。上流の著作権・許諾表示は保持する。
notice = "// Modified by PDF Analyzer: disable QueueOptimizer for rendering comparison; report image-size limits; reduce large stencils from packed bits for preview.\n"
for modified_path in (path, main_path):
    modified_path.write_text(notice + modified_path.read_text())
