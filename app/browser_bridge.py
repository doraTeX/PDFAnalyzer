"""HTTP/プロセスに依存しないブラウザ用解析境界。原本は仮想FS内のみ。"""
import json
from pathlib import Path
from types import SimpleNamespace
from app.trace import prepare
from app.compact import compact_manifest, write_page_manifests
from app.font_inspection import inspect_font
from app.inspection import image_details
from app.node_glyphs import first_used_cid, node_glyphs, initial_cid_index, unused_empty_glyphs
from app.cmap_metadata import cmap_ros
from app.stream_format import default_stream_format

ROOT=Path('/home/pyodide')
password=''

def _dispatch(raw, progress):
    global password
    r=json.loads(raw); action=r['action']; source=ROOT/'input.pdf'
    if action=='initialize':return '{}'
    if action=='analyze':
        password=r.get('password','')
        result=prepare(source,ROOT/'trace.pdf',progress,password,qpdf_result=SimpleNamespace(returncode=0,stdout=r['structure'].encode(),stderr=r.get('warning','').encode()))
        (ROOT/'initial-cid-index.json').write_text(json.dumps(initial_cid_index(result)))
        (ROOT/'manifest.json').write_text(json.dumps(result))
        compact=compact_manifest(result);write_page_manifests(compact,ROOT)
        return json.dumps({'pages':len(result['pages'])})
    if action=='manifest':
        filename='manifest-page-'+str(int(r['page'])) if r.get('page') else 'manifest-'+r['part'] if r.get('part') else 'manifest'
        return (ROOT/(filename+'.json')).read_text()
    if action=='pdf':
        if r['variant']=='original':(ROOT/'original.pdf').write_bytes(source.read_bytes())
        return 'null'
    if action=='font':
        num,gen=r['num'],r['gen'];glyph=r.get('glyph');node=r.get('node')
        check_usage = r.get('glyph_usage') and glyph is None and not node
        result=inspect_font(str(source),num,gen,glyph,r.get('font_index',0),password=password,
                            cid=r.get('cid'),include_empty=check_usage)
        if check_usage:
            result['unused_empty_glyphs'] = unused_empty_glyphs(str(source),num,gen,result,password)
        if result.get('cid_only') and glyph is None and not node:result['initial_cid']=first_used_cid(str(source),num,gen,result,password)
        if node:result['node']=node_glyphs(str(source),num,gen,node,result,password)
        return json.dumps(result,allow_nan=False)
    if action=='document-info':
        from app.document_metadata import document_details
        return json.dumps(document_details(source,password))
    if action=='image':return json.dumps(image_details(source,r['num'],r['gen'],password))
    if action=='stream':
        path=ROOT/'stream.bin';data=path.read_bytes()
        offset=min(max(0,int(r.get('offset',0))),len(data));chunk=data[offset:offset+min(4096,max(1,int(r.get('length',4096))))]
        lines=[{'offset':offset+i,'hex':chunk[i:i+16].hex(' '),'ascii':''.join(chr(b) if 32<=b<127 else '.' for b in chunk[i:i+16])} for i in range(0,len(chunk),16)]
        result={'offset':offset,'length':len(chunk),'total':len(data),'lines':lines,'text':chunk.decode('utf-8',errors='replace'),'decoded':r['decoded'],'default_format':default_stream_format(path),'cmap_ros':cmap_ros(data[:65536]) if r['decoded'] else None}
        path.unlink();return json.dumps(result)
    if action=='probe':
        import PIL,fontTools,pypdf,pdfminer
        from PIL import Image
        from app.fixtures import create_fixture
        create_fixture(ROOT/'probe.pdf')
        return json.dumps({'python':__import__('sys').version,'pypdf':pypdf.__version__,'fonttools':fontTools.__version__,'pillow':PIL.__version__,'pdfminer':pdfminer.__version__,'image':Image.new('RGB',(2,2)).getextrema()})
    raise ValueError('Unknown action')


def dispatch(raw, progress):
    """例外の内部情報をUIへ流さず、安定した診断コードに変換する。"""
    from app.trace import AnalysisError
    from pypdf.errors import LimitReachedError, PdfReadError
    from pypdf import apply_configuration
    import sys
    # Warning thresholds are lifted only after per-document user consent.
    # Parser nesting/cycle safeguards remain in force.
    from app.resource_consent import resource_consent, ResourceConsentRequired
    allowed = bool(json.loads(raw).get("allowHeavy"))
    capacity = sys.maxsize if allowed else 64 * 1024 * 1024
    fields = ('maximum_declared_stream_length', 'array_based_stream_maximum_output_length',
              'jbig2_maximum_output_length', 'lzw_maximum_output_length',
              'run_length_maximum_output_length', 'zlib_maximum_output_length',
              'brotli_maximum_output_length', 'flate_maximum_columns', 'flate_maximum_row_length',
              'image_maximum_buffer_size', 'stream_decoding_work_maximum_length',
              'stream_parsing_work_maximum_count',
              'page_tree_maximum_entries', 'outline_maximum_entries', 'xform_maximum_invocations_per_extraction')
    try:
        with resource_consent(allowed), apply_configuration(**{key: capacity for key in fields}):
            return _dispatch(raw, progress)
    except ResourceConsentRequired as exc:
        return json.dumps({"__error": {"code": "heavyOperation", "values": exc.values}})
    except AnalysisError as exc:
        return json.dumps({'__error': {'code': str(exc), 'values': exc.values}})
    except MemoryError:
        return json.dumps({'__error': {'code': 'memoryLimit'}})
    except LimitReachedError:
        return json.dumps({'__error': {'code': 'browserResourceLimit' if allowed else 'heavyOperation'}})
    except (RecursionError, PdfReadError, ValueError, KeyError, TypeError) as exc:
        nested = isinstance(exc, RecursionError) or 'RecursionError' in str(exc) or 'maximum recursion depth' in str(exc)
        return json.dumps({'__error': {'code': 'nestingLimit' if nested else 'invalidPdf', 'values': {'diagnostic': type(exc).__name__ + ': ' + str(exc)[:2000]}}})
    except Exception as exc:
        return json.dumps({'__error': {'code': 'browserAnalysisFailed', 'values': {'diagnostic': type(exc).__name__ + ': ' + str(exc)[:2000]}}})
