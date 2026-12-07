import ast
import json
import threading
import time
import unittest
from pathlib import Path
from contextvars import ContextVar
from types import SimpleNamespace as NS
from quote_job import QuoteJob

class QuoteJobTests(unittest.TestCase):
    def test_live_progress_then_result(self):
        gate=threading.Event()
        context=ContextVar('test',default=None)
        def fetch(*args):
            context.get()('request_snapshot')
            gate.wait(2)
            context.get()('headers_snapshot')
            return {'quotes':{'TEST':{'price':1}}}
        job=QuoteJob('one',fetch,[],{},context)
        try:
            for _ in range(100):
                if any(e['stage']=='request_snapshot' for e in job.snapshot()['trace']): break
                time.sleep(.005)
            self.assertEqual(job.snapshot()['phase'],'running')
            self.assertEqual(job.snapshot()['trace'][-1]['stage'],'request_snapshot')
        finally: gate.set()
        for _ in range(100):
            if 'phase' not in job.snapshot(): break
            time.sleep(.005)
        self.assertEqual(job.snapshot()['quotes']['TEST']['price'],1)
        self.assertEqual(job.snapshot()['trace'][-1]['stage'],'backend_complete')

    def test_internal_error_does_not_leak_exception_message(self):
        context=ContextVar('test',default=None)
        def fetch(*args): raise RuntimeError('SECRET')
        job=QuoteJob('two',fetch,[],{},context)
        for _ in range(100):
            if 'phase' not in job.snapshot(): break
            time.sleep(.005)
        self.assertNotIn('SECRET',str(job.snapshot()))
        self.assertIn('RuntimeError',job.snapshot()['error'])

    def test_fragment_deduplicates_and_rejects_overlapping_job(self):
        method=next(n for n in ast.parse(Path(__file__).with_name('streamlit_app.py').read_text()).body if isinstance(n,ast.FunctionDef) and n.name=='render_ledger')
        self.assertEqual([ast.unparse(d) for d in method.decorator_list], ['st.fragment'])
        method.decorator_list=[]
        replies=[]; jobs=[]
        class FakeJob:
            def __init__(self,identifier,*args): self.id=identifier; jobs.append(self)
            def snapshot(self): return {'id':self.id,'phase':'running'}
        def component(**kw): replies.append(kw['reply'])
        st=NS(session_state={'ledger_html':'test'},secrets={},components=NS(v1=NS(declare_component=lambda *a,**k:component)))
        ns=dict(st=st,ROOT=Path('.'),QuoteJob=FakeJob,ledger_component=lambda:component,
                quote_backend=NS(fetch_us_quotes=None,QUOTE_PROGRESS=None))
        exec(compile(ast.Module(body=[method],type_ignores=[]),'test','exec'),ns)
        run=ns['render_ledger']
        run()
        self.assertIsNone(replies[-1])
        self.assertEqual(len(jobs), 0)
        st.session_state['ledger']={'id':'one','symbols':['TEST']}
        run(); run()
        self.assertEqual(len(jobs),1)
        self.assertEqual(replies[-1]['phase'],'running')
        st.session_state['ledger']={'id':'one','pollSequence':1}
        run()
        self.assertEqual(replies[-1]['pollSequence'],1)
        st.session_state['ledger']={'id':'two','symbols':['TEST']}
        run(); run()
        self.assertEqual(len(jobs),1)
        self.assertEqual(replies[-1]['id'],'two')
        self.assertIn('未重複',replies[-1]['error'])

    def test_keyed_component_receives_ack_and_result_without_changing_identity(self):
        from streamlit.proto.WidgetStates_pb2 import WidgetStates
        from streamlit.testing.v1 import AppTest
        root = Path(__file__).resolve().parent
        tree = ast.parse((root / 'streamlit_app.py').read_text())
        names = {'ledger_component', 'render_ledger'}
        script = f"""
import streamlit as st
from pathlib import Path
from types import SimpleNamespace as NS
ROOT = Path({str(root)!r})
class QuoteJob:
    def __init__(self, identifier, *args):
        self.id = identifier
        st.session_state['starts'] = st.session_state.get('starts', 0) + 1
    def snapshot(self):
        if st.session_state.get('finished'):
            return {{'id':self.id, 'quotes':{{'TEST':{{'price':100}}}}}}
        return {{'id':self.id, 'phase':'running'}}
quote_backend = NS(fetch_us_quotes=None, QUOTE_PROGRESS=None)
st.session_state['ledger_html'] = '<main>test ledger</main>'
"""
        script += '\n'.join(ast.unparse(n) for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in names)
        app = AppTest.from_string(script + '\nrender_ledger()\n')
        app.secrets['futu'] = {'app_key':'synthetic'}
        app.run()
        self.assertFalse(app.exception)
        def component():
            return app.get('component_instance')[0].proto
        component_id = component().id
        self.assertIsNone(json.loads(component().json_args)['reply'])
        def submit(payload):
            state = WidgetStates()
            widget = state.widgets.add()
            widget.id = component_id
            widget.json_value = json.dumps(payload)
            app._run(state)
            self.assertFalse(app.exception)
            self.assertEqual(component().id, component_id)
            self.assertEqual(json.loads(component().json_args)['html'], '<main>test ledger</main>')
            return json.loads(component().json_args)['reply']
        self.assertEqual(submit({'id':'one','symbols':['TEST']})['phase'], 'running')
        self.assertEqual(submit({'id':'one','pollSequence':1})['pollSequence'], 1)
        app.session_state['finished'] = True
        result = submit({'id':'one','pollSequence':2})
        self.assertEqual(result['pollSequence'], 2)
        self.assertEqual(result['quotes']['TEST']['price'], 100)
        self.assertEqual(app.session_state['starts'], 1)

if __name__=='__main__': unittest.main()
