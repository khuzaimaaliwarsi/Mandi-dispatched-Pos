import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function AddCategoryDialog({ open, onOpenChange, onCreated }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (catName) => erpService.expenses.createCategory({ name: catName }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      onCreated?.(created);
      setName('');
      setErrorMsg('');
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to create category.'),
  });

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate(name);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add Expense Category"
      subtitle="Custom categories persist across Expense Management and reports."
      className="max-w-[420px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <Label htmlFor="ec-name">Category Name *</Label>
          <Input
            id="ec-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Office Stationery, Fuel & Generator"
            autoFocus
          />
        </div>
        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Category'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
