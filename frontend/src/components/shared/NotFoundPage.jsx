import { useNavigate } from 'react-router-dom';
import { PageHeader } from './PageHeader';
import { SectionPanel } from './SectionPanel';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div>
      <PageHeader
        title="Page not found"
        description="The requested route or record ID does not exist in this workspace."
        actions={
          <Button variant="primary" onClick={() => navigate('/')}>
            Back to Dashboard
          </Button>
        }
      />
      <SectionPanel title="Invalid route">
        <p className="text-[13px] text-[var(--erp-muted)]">
          Use the sidebar navigation or press{' '}
          <kbd className="px-1.5 py-0.5 border border-[var(--erp-border)] rounded bg-[#f8fafb] text-[11px]">
            Ctrl K
          </kbd>{' '}
          to jump to any approved ERP page.
        </p>
      </SectionPanel>
    </div>
  );
}
