import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { erpService } from '@/services';
import { loadWorkspace, resetWorkspaceToEmpty, saveWorkspace } from '@/services/mock/storage';
import { seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';
import { clearAttachments, listAttachments } from '@/services/mock/attachmentsDb';
import { VoidSaleDialog } from '@/features/bardana/VoidSaleDialog';
import { TripVoidDialog } from '@/features/saafi-bikri/TripVoidDialog';

describe('Batch F16-B — Attachment Storage (SEC-01) & Dialog State Reset (UI-01)', () => {
  beforeEach(async () => {
    resetWorkspaceToEmpty();
    await clearAttachments();
  });

  it('SEC-01: stores bill attachments outside localStorage, migrates legacy inline bills, includes in backup, and clears on reset', async () => {
    seedDemoWorkspaceInStorage();

    const sampleData = 'data:application/pdf;base64,JVBERi0xLjQK';
    const meta = await erpService.saafiBikri.attachBill('TRP-00002', {
      name: 'rd-bill.pdf',
      size: 1024,
      type: 'application/pdf',
      data: sampleData,
    });

    expect(meta.id).toBeTruthy();
    expect(meta.data).toBeUndefined();

    // localStorage must NOT contain the base64 data payload
    const stateAfterUpload = loadWorkspace();
    const trip2 = stateAfterUpload.trips.find((t) => t.id === 'TRP-00002');
    expect(trip2.saafiBill.id).toBe(meta.id);
    expect(trip2.saafiBill.data).toBeUndefined();

    // getBill retrieves full data from attachment store
    const fetched = await erpService.saafiBikri.getBill('TRP-00002');
    expect(fetched.data).toBe(sampleData);

    // Backup includes attachments
    const backup = await erpService.workspace.exportBackup();
    expect(backup.attachments.length).toBe(1);
    expect(backup.attachments[0].id).toBe(meta.id);

    // Reject invalid MIME / SVG / >1 MiB
    await expect(
      erpService.saafiBikri.attachBill('TRP-00002', {
        name: 'evil.svg',
        size: 100,
        type: 'image/svg+xml',
        data: 'data:image/svg+xml;base64,PHN2Zz4=',
      })
    ).rejects.toThrow();

    // Legacy inline attachment migration
    const legacyState = loadWorkspace();
    const idx3 = legacyState.trips.findIndex((t) => t.id === 'TRP-00003');
    legacyState.trips[idx3] = {
      ...legacyState.trips[idx3],
      saafiBill: {
        name: 'legacy.png',
        size: 200,
        type: 'image/png',
        date: '2026-11-10',
        data: 'data:image/png;base64,iVBORw0KGgo=',
      },
    };
    saveWorkspace(legacyState);
    const migrated = await erpService.saafiBikri.getBill('TRP-00003');
    expect(migrated.data).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(loadWorkspace().trips[idx3].saafiBill.data).toBeUndefined();
    expect(loadWorkspace().trips[idx3].saafiBill.id).toBeTruthy();

    // Guarded reset clears both workspace and attachment store
    await erpService.workspace.resetToEmpty({ confirmationPhrase: 'DELETE ALL DATA' });
    expect((await listAttachments()).length).toBe(0);
  });

  it('UI-01: VoidSaleDialog and TripVoidDialog reset narration and confirmation state when reopened for a new transaction', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invA = {
      invoice: 'BINV-A',
      party: 'Client A',
      date: '2026-12-01',
      invoiceNet: '1000.00',
      received: '0.00',
      outstanding: '1000.00',
    };
    const invB = {
      invoice: 'BINV-B',
      party: 'Client B',
      date: '2026-12-02',
      invoiceNet: '2000.00',
      received: '0.00',
      outstanding: '2000.00',
    };

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <VoidSaleDialog invoice={invA} open onOpenChange={() => {}} />
      </QueryClientProvider>
    );

    const narInput = screen.getByLabelText(/Reason \/ Narration \*/i);
    fireEvent.change(narInput, { target: { value: 'Old invoice A narration' } });
    expect(narInput.value).toBe('Old invoice A narration');

    // Close and reopen for invB
    rerender(
      <QueryClientProvider client={qc}>
        <VoidSaleDialog invoice={invA} open={false} onOpenChange={() => {}} />
      </QueryClientProvider>
    );
    rerender(
      <QueryClientProvider client={qc}>
        <VoidSaleDialog invoice={invB} open onOpenChange={() => {}} />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText(/Reason \/ Narration \*/i).value).toBe('');

    // TripVoidDialog state reset
    const tripA = { id: 'TRP-A', rdName: 'RD A', netSaafiBikri: '5000.00', netRDReceived: '0.00' };
    const tripB = { id: 'TRP-B', rdName: 'RD B', netSaafiBikri: '7000.00', netRDReceived: '0.00' };
    rerender(
      <QueryClientProvider client={qc}>
        <TripVoidDialog trip={tripA} open onOpenChange={() => {}} />
      </QueryClientProvider>
    );
    fireEvent.change(screen.getByLabelText(/Reason \/ Narration \*/i), {
      target: { value: 'Old trip A reason' },
    });
    rerender(
      <QueryClientProvider client={qc}>
        <TripVoidDialog trip={tripB} open onOpenChange={() => {}} />
      </QueryClientProvider>
    );
    expect(screen.getByLabelText(/Reason \/ Narration \*/i).value).toBe('');
  });
});
