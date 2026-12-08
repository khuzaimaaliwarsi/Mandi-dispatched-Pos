import { useEffect, useRef } from 'react';
import {
  REPORT_PRINT_CSS,
  buildPageRuleCss,
  buildReportPrintBodyHtml,
  getActivePrintSpec,
  subscribeActivePrintSpec,
} from '@/lib/reportPrint';

export function PrintPortalHost() {
  const hostRef = useRef(null);

  useEffect(() => {
    const syncPortal = (isPrinting) => {
      const el = hostRef.current;
      const spec = getActivePrintSpec();
      if (!el) return;

      const existingRule = document.getElementById('erp-dynamic-print-style');
      if (isPrinting && spec) {
        document.body.dataset.reportPrint = 'true';
        const pageRule = buildPageRuleCss(spec, spec.profile || {});
        const styleCss = `${REPORT_PRINT_CSS}\n${pageRule}`;
        if (existingRule) {
          existingRule.textContent = styleCss;
        } else {
          const styleEl = document.createElement('style');
          styleEl.id = 'erp-dynamic-print-style';
          styleEl.textContent = styleCss;
          document.head.appendChild(styleEl);
        }
        el.innerHTML = buildReportPrintBodyHtml(spec, spec.profile || {});
      } else {
        delete document.body.dataset.reportPrint;
        el.innerHTML = '';
        if (existingRule) existingRule.remove();
      }
    };

    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
    const onBeforePrint = () => syncPortal(true);
    const onAfterPrint = () => syncPortal(false);
    const onMediaChange = (ev) => syncPortal(Boolean(ev.matches));

    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    if (mq?.addEventListener) {
      mq.addEventListener('change', onMediaChange);
    }

    const unsubscribe = subscribeActivePrintSpec(() => {
      if (mq?.matches || document.body.dataset.reportPrint === 'true') {
        syncPortal(true);
      }
    });

    if (mq?.matches) {
      syncPortal(true);
    }

    return () => {
      unsubscribe();
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
      if (mq?.removeEventListener) {
        mq.removeEventListener('change', onMediaChange);
      }
      delete document.body.dataset.reportPrint;
      const existingRule = document.getElementById('erp-dynamic-print-style');
      if (existingRule) existingRule.remove();
    };
  }, []);

  return <div id="erp-print-portal" ref={hostRef} className="print-portal-only" />;
}
