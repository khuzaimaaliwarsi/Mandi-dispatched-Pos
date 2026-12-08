import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { erpService } from '@/services';
import { renderDocumentHtml } from '@/lib/documentHtml';
import { downloadPdf, withPdfFonts } from '@/lib/pdfDownload';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';

export function DocumentPreviewPage() {
  const { kind = 'auto', id = '' } = useParams();
  const navigate = useNavigate();
  const [format, setFormat] = useState('80mm');
  const [popupWarning, setPopupWarning] = useState('');
  const [downloading, setDownloading] = useState(false);
  const downloadLock = useRef(false);

  const { data: doc, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['documents', kind, id],
    queryFn: () => erpService.documents.get(kind, id),
    enabled: Boolean(id),
  });

  const previewHtml = useMemo(() => {
    if (!doc) return '';
    return withPdfFonts(renderDocumentHtml(doc, format, { preview: true }));
  }, [doc, format]);

  if (isLoading) {
    return <LoadingState label="Preparing canonical document..." />;
  }

  if (isError && error?.status !== 404) {
    return (
      <SectionPanel title="Unable to load document">
        <p className="text-[13px] text-[var(--erp-muted)] mb-3">{error?.message || 'Request failed'}</p>
        <div className="flex gap-2"><Button onClick={() => navigate(-1)}>Go Back</Button><Button onClick={() => refetch()}>Try Again</Button></div>
      </SectionPanel>
    );
  }

  if (!doc) {
    return (
      <SectionPanel title="Document not found">
        <p className="text-[13px] text-[var(--erp-muted)] mb-3">
          No source record found for reference <strong>{id}</strong>.
        </p>
        <Button onClick={() => navigate(-1)}>Go Back</Button>
      </SectionPanel>
    );
  }

  const handlePrint = async () => {
    if (downloadLock.current) return;
    downloadLock.current = true;
    setDownloading(true);
    setPopupWarning('');
    try {
      await downloadPdf(previewHtml, `${doc.ref}-${format}`, format);
    } catch (err) {
      setPopupWarning(err?.message || 'PDF download failed. Please retry.');
    } finally {
      downloadLock.current = false;
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={doc.title}
        description={`${doc.ref} · ${doc.date || '—'} · ${doc.partyName || '—'}`}
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <Button onClick={() => navigate(-1)}>Back</Button>
            <Button variant="primary" onClick={handlePrint} disabled={downloading}>
              {downloading ? 'Preparing PDF...' : format === 'A4' ? 'Download A4 PDF' : 'Download 80mm PDF'}
            </Button>
          </div>
        }
      />

      <SectionPanel bodyClassName="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2" role="group" aria-label="Document format toggle">
            <Button
              variant={format === '80mm' ? 'primary' : 'default'}
              aria-pressed={format === '80mm'}
              onClick={() => setFormat('80mm')}
            >
              80mm Thermal
            </Button>
            <Button
              variant={format === 'A4' ? 'primary' : 'default'}
              aria-pressed={format === 'A4'}
              onClick={() => setFormat('A4')}
            >
              A4 Invoice
            </Button>
          </div>
          <span className="text-[12px] text-[var(--erp-muted)]">
            Canonical source data ·{' '}
            {format === 'A4' ? 'A4 (186mm printable)' : '80mm Thermal (72mm printable)'}
          </span>
        </div>

        {popupWarning && (
          <p className="text-[12px] text-[var(--erp-warning)] font-medium">{popupWarning}</p>
        )}

        <div className="flex justify-center rounded-[6px] border border-[var(--erp-border)] bg-[#f1f5f9] p-4 overflow-x-auto">
          <iframe
            title={`${doc.title} (${format} preview)`}
            srcDoc={previewHtml}
            className="bg-white border border-[var(--erp-border)] shadow-sm"
            style={{
              width: format === 'A4' ? '200mm' : '84mm',
              minHeight: '560px',
            }}
          />
        </div>
      </SectionPanel>
    </div>
  );
}
