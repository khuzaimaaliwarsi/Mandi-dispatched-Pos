import { useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { renderReportPrintHtml, setActivePrintSpec } from '@/lib/reportPrint';
import { downloadPdf, withPdfFonts } from '@/lib/pdfDownload';
import { exportPrintSpecXlsx } from '@/lib/exports';

export function usePrintableReport(spec, { filename, sheetName } = {}) {
  const pdfLock = useRef(false);
  const { data: profile } = useQuery({
    queryKey: ['settings', 'profile'],
    queryFn: () => erpService.settings.getProfile(),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!spec) {
      setActivePrintSpec(null);
      return undefined;
    }
    setActivePrintSpec({ ...spec, profile: spec.profile || profile || null });
    return () => {
      setActivePrintSpec(null);
    };
  }, [spec, profile]);

  const handlePrint = useCallback(async () => {
    if (!spec || pdfLock.current) return;
    pdfLock.current = true;
    try {
      const html = withPdfFonts(renderReportPrintHtml(spec, spec.profile || profile || {}));
      await downloadPdf(html, String(filename || spec.title || 'report').replace(/\.xlsx$/i, ''), 'report');
    } catch (err) {
      window.alert(err?.message || 'PDF download failed. Please retry.');
    } finally {
      pdfLock.current = false;
    }
  }, [spec, profile, filename]);

  const handleExportXlsx = useCallback(() => {
    if (!spec) return null;
    return exportPrintSpecXlsx(spec, {
      filename,
      sheetName,
      profile: spec.profile || profile || {},
    });
  }, [spec, filename, sheetName, profile]);

  return { handlePrint, handleExportXlsx, profile };
}
