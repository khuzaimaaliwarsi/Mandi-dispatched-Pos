import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export function ConfirmStoreBags({ storeId, receiptId }) {
  const [bags, setBags] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => erpService.stores.confirmBags(storeId, receiptId, { bags: Number(bags), idempotencyKey: key }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['stores'] });
      client.invalidateQueries({ queryKey: ['trips'] });
    }
  });
  return <div className="space-y-1">
    <Input type="number" min="1" step="1" aria-label="Actual received bags" value={bags}
      onChange={e => { setBags(e.target.value); setKey(crypto.randomUUID()); }} />
    <Button type="button" disabled={mutation.isPending || !Number.isSafeInteger(Number(bags)) || Number(bags) < 1}
      onClick={() => mutation.mutate()}>Confirm bags</Button>
    {mutation.error && <p role="alert">{mutation.error.message}</p>}
  </div>;
}
