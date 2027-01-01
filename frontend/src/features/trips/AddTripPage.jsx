import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { erpService } from '@/services';
import { buildTripCreatePayload } from '@/services/api/tripCreatePayload';
import { D, add, mul, round2, sub, sumBy, toFixed2 } from '@/domain/money';
import { calcPurchaseLine } from '@/domain/trips';
import { brokerageModePatch, isManualBrokerage, resolveBrokeragePreview } from '@/domain/tripBrokerage.mjs';
import { compactPurchaseDecimal, formatOperationalQuantity, formatPostedRate, hasWeightInput, resolveWeightPreview, suggestStoreReceiptLoad, suggestTripLoad, validPurchaseDecimal } from '@/domain/purchaseByWeight.mjs';
import { allocateFromLots } from '@/domain/inventory';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { ConfirmAction } from '@/components/shared/ConfirmAction';
import { LoadingState } from '@/components/shared/LoadingState';
import { PartySelectWithCreate } from '@/features/parties/PartySelectWithCreate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { validContactPhone } from '@/lib/phone';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { TripLoadFields, validTripLoad } from './TripLoadFields';
import { RdAllocationFields } from './RdAllocationFields';
import { TripEditUnlockDialog } from './TripEditUnlockDialog';
import { AddStoreDialog } from '@/features/stores/AddStoreDialog';
import { formatPkr } from '@/lib/formatters';
import { cn } from '@/lib/utils';

const STEPS = [
  { key: 'goods', num: '01', title: 'Supplier & Commodity' },
  { key: 'brokerage', num: '02', title: 'Brokerage' },
  { key: 'info', num: '03', title: 'Trip Information' },
  { key: 'expenses', num: '04', title: 'Trip Expenses' },
  { key: 'bardana', num: '05', title: 'Bardana Usage' },
  { key: 'summary', num: '06', title: 'Cost Summary' },
];

const EXPENSE_ROLE_OPTIONS = [
  { role: 'Other', expenseType: 'Store Rent', label: 'Store Rent / Storage' },
  { role: 'Labour', label: 'Labour' },
  { role: 'Selector', label: 'Selector' },
  { role: 'Transporter', label: 'Transporter / Truck Rent' },
  { role: 'Direct Vendor', label: 'Direct Vendor' },
  { role: 'Other', expenseType: 'AllahoAkbar', label: 'AllahoAkbar' },
  { role: 'Other', expenseType: 'Other Direct Cost', label: 'Other Direct Cost' },
];

function createEmptyGoodLine(defaultUnit = { name: 'KG', kgPerUnit: 1 }) {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    supplierId: '',
    billRef: '',
    commodity: '',
    variety: '',
    lotNumber: '',
    purchaseMode: 'WEIGHT',
    entryQty: '',
    entryUnit: defaultUnit.name,
    kgPerUnit: defaultUnit.kgPerUnit,
    inputWeightKg: '',
    entryRate: '',
    payMode: 'unpaid',
    paidAmount: '0.00',
    paymentAccount: '',
    brokerId: '',
    brokerageMethod: 'PER_KG',
    brokerageManualAmount: null,
    brokerageRatePerKg: '0',
    brokerPayMode: 'unpaid',
    brokerPaidAmount: '0.00',
    brokerPaymentAccount: '',
  };
}

function createEmptyExpenseLine() {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'Labour',
    type: 'Labour',
    partyId: '',
    details: '',
    amount: '',
    payMode: 'unpaid',
    paidAmount: '0.00',
    paymentAccount: '',
  };
}

function createEmptyBardanaLine() {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    itemId: '',
    sent: '',
    used: '0',
    back: '0',
  };
}

function buildInitialDraft(existingTrip) {
  if (!existingTrip) {
    return {
      date: todayKarachi(),
      truck: '',
      from: '',
      to: '',
      driver: '',
      driverPhone: '',
      rdId: '',
      rdAllocations: [],
      loadUnitId: '',
      loadQuantity: '',
      bagCount: '',
      notes: '',
      position: 'At Store',
      storeName: '',
      storeOwner: '',
      storeLocation: '',
      storePhone: '',
      dispatchDate: todayKarachi(),
      dispatchTime: '09:00',
      goods: [createEmptyGoodLine()],
      expenses: [],
      bardanaItems: [],
    };
  }

  return {
    date: existingTrip.date || todayKarachi(),
    truck: existingTrip.truck || '',
    from: existingTrip.from || '',
    to: existingTrip.to || '',
    driver: existingTrip.driver || '',
    driverPhone: existingTrip.driverPhone || existingTrip.driver_phone || '',
    rdId: existingTrip.rd?.id || '',
    rdAllocations: existingTrip.rd_allocations || [],
    loadUnitId: existingTrip.registered_load?.unitId || '',
    loadQuantity: existingTrip.registered_load?.quantity || '',
    bagCount: existingTrip.registered_load?.bagCount || '',
    notes: existingTrip.notes || '',
    position:
      existingTrip.status === 'Dispatched' || existingTrip.status === 'Arrived'
        ? 'Direct Dispatch'
        : 'At Store',
    storeName: existingTrip.storeName || '',
    storeOwner: existingTrip.storeOwner || '',
    storeLocation: existingTrip.storeLocation || '',
    storePhone: existingTrip.storePhone || '',
    dispatchDate: existingTrip.dispatchDate || todayKarachi(),
    dispatchTime: existingTrip.dispatchAt
      ? new Date(existingTrip.dispatchAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      : '09:00',
    goods: (existingTrip.goods || []).map((g, i) => {
      const calc = calcPurchaseLine(g);
      const paid = sumBy(g.payments || [], (p) => p.amount || 0);
      const bpaid = sumBy(g.bpay || [], (p) => p.amount || 0);
      return {
        ...g,
        entryRate: g.entryRate != null && g.entryRate !== '' ? toFixed2(g.entryRate) : '',
        localKey: g.id || `eg-${i}`,
        preserveExistingPayments: true,
        payMode: paid.eq(0) ? 'unpaid' : paid.gte(calc.purchaseAmount) ? 'full' : 'partial',
        paidAmount: toFixed2(paid),
        paymentAccount: g.payments?.[0]?.method || '',
        brokerPayMode: bpaid.eq(0)
          ? 'unpaid'
          : bpaid.gte(calc.brokerageAmount)
            ? 'full'
            : 'partial',
        brokerPaidAmount: toFixed2(bpaid),
        brokerPaymentAccount: g.bpay?.[0]?.method || '',
      };
    }),
    expenses: (existingTrip.expenses || []).map((e, i) => {
      const paid = sumBy(e.payments || [], (p) => p.amount || 0);
      return {
        ...e,
        localKey: e.id || `ee-${i}`,
        preserveExistingPayments: true,
        payMode: paid.eq(0) ? 'unpaid' : paid.gte(e.amount || 0) ? 'full' : 'partial',
        paidAmount: toFixed2(paid),
        paymentAccount: e.payments?.[0]?.method || '',
      };
    }),
    bardanaItems: (existingTrip.issues || []).map((issue, i) => ({ ...issue, localKey: issue.id || `eb-${i}` })),
  };
}

export function AddTripPage() {
  const { tripId } = useParams();
  const isEdit = Boolean(tripId);
  const navigate = useNavigate();
  const location = useLocation();
  const [editAuth, setEditAuth] = useState(() => location.state?.editAuth || null);
  const requestedStep = new URLSearchParams(location.search).get('step');
  const initialStepIndex = Math.max(
    0,
    STEPS.findIndex((s) => s.key === requestedStep)
  );

  const { data: existingTrip, isLoading: loadingExisting, error: loadError } = useQuery({
    queryKey: ['trips', 'detail', tripId],
    queryFn: () => erpService.trips.get(tripId),
    enabled: isEdit,
  });

  if (isEdit && loadingExisting) {
    return <LoadingState label="Loading trip details..." />;
  }

  if (isEdit && existingTrip?.status === 'Closed') {
    return (
      <SectionPanel title="Trip is closed">
        <p className="text-[13px] text-[var(--erp-muted)]">
          Closed trips cannot be edited. You can still view the statement and post settlements.
        </p>
        <Button className="mt-3" onClick={() => navigate(`/trips/${tripId}`)}>
          Back to Trip Statement
        </Button>
      </SectionPanel>
    );
  }

  if (isEdit && !existingTrip) {
    return <SectionPanel title="Unable to load trip"><p role="alert">{loadError?.message || 'Trip not found'}</p><Button onClick={() => navigate('/trips')}>Back to trips</Button></SectionPanel>;
  }

  if (isEdit && !editAuth) {
    return (
      <div className="p-6">
        <TripEditUnlockDialog
          open
          onOpenChange={(open) => {
            if (!open) navigate(`/trips/${tripId}`);
          }}
          tripCode={existingTrip?.code || existingTrip?.display_code}
          onUnlocked={(creds) => setEditAuth(creds)}
        />
      </div>
    );
  }

  return (
    <TripWizardForm
      key={tripId || 'new'}
      tripId={tripId}
      isEdit={isEdit}
      lockRegistrationDate={isEdit}
      existingTrip={existingTrip}
      editAuth={editAuth}
      initialDraft={buildInitialDraft(existingTrip)}
      initialStepIndex={initialStepIndex}
    />
  );
}

function TripWizardForm({ tripId, isEdit, lockRegistrationDate, initialDraft, existingTrip: loadedTrip, editAuth, initialStepIndex = 0 }) {
  const [existingTrip] = useState(loadedTrip);
  const isStoreDispatch = Boolean(isEdit && existingTrip?.storeDispatch);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [stepIndex, setStepIndex] = useState(initialStepIndex);
  const [errorMsg, setErrorMsg] = useState('');
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [addStoreOpen, setAddStoreOpen] = useState(false);

  const { data: storesList = [] } = useQuery({
    queryKey: ['stores', 'directory'],
    queryFn: () => erpService.stores.list(),
  });

  const { data: nextId } = useQuery({
    queryKey: ['trips', 'nextId'],
    queryFn: () => erpService.trips.getNextId(),
    enabled: !isEdit,
  });

  const { data: units = [] } = useQuery({
    queryKey: ['settings', 'units', 'commodity-active'],
    queryFn: () => erpService.settings.getUnits({ commodityOnly: true, activeOnly: true }),
  });

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const [draft, setDraft] = useState(initialDraft);
  // At Store receives the Step 01 purchase quantity. It cannot be overridden
  // from Step 03, and is derived synchronously for validation and submission.
  const autoStoreLoad = !isEdit && draft.position === 'At Store';
  const storeReceiptLoad = useMemo(
    () => autoStoreLoad ? suggestStoreReceiptLoad(draft.goods, units) : null,
    [autoStoreLoad, draft.goods, units],
  );
  const registeredUnitId = autoStoreLoad ? (storeReceiptLoad?.unitId || '') : draft.loadUnitId;
  const registeredQuantity = autoStoreLoad ? (storeReceiptLoad?.quantity || '') : draft.loadQuantity;
  // Direct Dispatch retains its existing manually editable load suggestion.
  // Existing posted trips retain their historical registered load.
  useEffect(() => {
    if (isEdit || draft.position === 'At Store' || stepIndex < 2 || draft.loadManuallyEdited) return;
    const suggestion = suggestTripLoad(draft.goods, units);
    const unitId = suggestion?.unitId || '';
    const quantity = suggestion?.quantity || '';
    setDraft(prev => {
      if (prev.loadManuallyEdited || (prev.loadUnitId === unitId && prev.loadQuantity === quantity)) return prev;
      return { ...prev, loadUnitId: unitId, loadQuantity: quantity };
    });
  }, [isEdit, stepIndex, draft.goods, draft.position, draft.loadManuallyEdited, units]);
  const canEditLoad = !isEdit || ['Open', 'At Store'].includes(existingTrip.status);
  const loadChanged = !isEdit || draft.loadUnitId !== (existingTrip.registered_load?.unitId || '') || draft.loadQuantity !== (existingTrip.registered_load?.quantity || '') || String(draft.bagCount || '') !== String(existingTrip.registered_load?.bagCount || '');
  const [additionDate, setAdditionDate] = useState(() => todayKarachi());
  const stockAsOf = isEdit ? additionDate : draft.date;
  const { data: stockItems = [] } = useQuery({
    queryKey: ['inventory', 'itemsWithStock', stockAsOf],
    queryFn: () => erpService.inventory.listItemsWithStock(stockAsOf || todayKarachi()),
  });
  const [createRequestKey] = useState(() => crypto.randomUUID());

  const { data: warehouseLotsMap = {} } = useQuery({
    queryKey: ['inventory', 'lotsMap', isEdit ? additionDate : draft.date],
    queryFn: () => erpService.inventory.listWarehouseLotsMap((isEdit ? additionDate : draft.date) || todayKarachi()),
  });

  const saveMutation = useMutation({
    mutationFn: async (payload) => {
      if (!isEdit) return erpService.trips.create(payload);
      const { revisionPayload, ...updatePayload } = payload;
      const updated = await erpService.trips.update(tripId, updatePayload);
      if (revisionPayload) {
        await erpService.trips.revise(tripId, revisionPayload);
      }
      return updated;
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      const savedId = isEdit ? tripId : (saved?.id || saved?.documentId || saved?.document_id);
      if (savedId) navigate(`/trips/${savedId}`);
      else navigate('/trips');
    },
    onError: (err) => {
      setErrorMsg([err.message || 'Unable to save trip.', ...Object.entries(err.fieldErrors || {}).map(([key, value]) => `${key}: ${value}`)].join(' | '));
    },
  });

  const summary = useMemo(() => {
    const posted = isEdit ? existingTrip?.totals : null;
    let totalWeightKg = D(0);
    let goodsTotal = D(0);
    let goodsPaid = D(0);
    let brokerTotal = D(0);
    let brokerPaid = D(0);

    for (const g of draft.goods) {
      if (isEdit && g.id) {
        if (!editAuth) continue;
        const orig = (existingTrip?.goods || []).find((x) => x.id === g.id);
        if (!orig) continue;
        const origCalc = calcPurchaseLine(orig);
        const newCalc = calcPurchaseLine(g);
        totalWeightKg = add(totalWeightKg, sub(newCalc.weightKg, origCalc.weightKg));
        goodsTotal = add(goodsTotal, sub(newCalc.purchaseAmount, origCalc.purchaseAmount));
        brokerTotal = add(brokerTotal, sub(newCalc.brokerageAmount, origCalc.brokerageAmount));
        continue;
      }
      const qty = Number((hasWeightInput(g) ? g.inputWeightKg : g.entryQty) || 0);
      const rate = Number(g.entryRate || 0);
      if (qty > 0 && rate >= 0) {
        const calc = calcPurchaseLine(g);
        totalWeightKg = add(totalWeightKg, calc.weightKg);
        goodsTotal = add(goodsTotal, calc.purchaseAmount);
        brokerTotal = add(brokerTotal, calc.brokerageAmount);
      }
      goodsPaid = add(
        goodsPaid,
        g.payMode === 'full' ? calcPurchaseLine(g).purchaseAmount : g.paidAmount || 0
      );
      brokerPaid = add(
        brokerPaid,
        g.brokerPayMode === 'full' ? calcPurchaseLine(g).brokerageAmount : g.brokerPaidAmount || 0
      );
    }

    let expensesTotal = D(0);
    let expensesPaid = D(0);
    for (const ex of draft.expenses) {
      if (isEdit && ex.id) {
        if (!editAuth) continue;
        const orig = (existingTrip?.expenses || []).find((x) => x.id === ex.id);
        if (!orig) continue;
        expensesTotal = add(expensesTotal, sub(round2(ex.amount || 0), round2(orig.amount || 0)));
        continue;
      }
      const amt = round2(ex.amount || 0);
      expensesTotal = add(expensesTotal, amt);
      expensesPaid = add(expensesPaid, ex.payMode === 'full' ? amt : ex.paidAmount || 0);
    }

    let bardanaConsumedCost = D(0);
    const clonedLotsByItem = {};
    const effectiveDate = (isEdit ? additionDate : draft.date) || todayKarachi();
    for (const b of draft.bardanaItems) {
      if (isEdit && b.id) continue;
      const used = Number(b.used || 0);
      if (!b.itemId || used <= 0) continue;
      if (!clonedLotsByItem[b.itemId]) {
        const src = warehouseLotsMap[b.itemId]?.lots || [];
        clonedLotsByItem[b.itemId] = src.map((l) => ({ ...l, qty: Number(l.qty || 0) }));
      }
      try {
        const allocs = allocateFromLots(clonedLotsByItem[b.itemId], used, effectiveDate);
        for (const a of allocs) {
          bardanaConsumedCost = add(bardanaConsumedCost, a.cost);
          const targetLot = clonedLotsByItem[b.itemId].find((l) => l.id === a.id);
          if (targetLot) targetLot.qty -= a.qty;
        }
      } catch {
        const item = stockItems.find((x) => x.id === b.itemId);
        if (item) {
          bardanaConsumedCost = add(
            bardanaConsumedCost,
            mul(used, item.nextUnitCost || item.avgCost || item.cost || 0)
          );
        }
      }
    }

    const totalCost = round2(
      add(add(add(goodsTotal, brokerTotal), expensesTotal), bardanaConsumedCost)
    );
    const externalPaid = round2(add(add(goodsPaid, brokerPaid), expensesPaid));
    const deltaPayable = sub(add(add(goodsTotal, brokerTotal), expensesTotal), externalPaid);
    const totalExternalPayable = add(deltaPayable, posted?.tripPayable || 0);
    const externalPayable = totalExternalPayable.lt(0) ? D(0) : round2(totalExternalPayable);

    return {
      totalWeightKg: add(totalWeightKg, isEdit ? sumBy(existingTrip.goods || [], (g) => g.weight_kg || calcPurchaseLine(g).weightKg) : 0).toFixed(2),
      goodsTotal: toFixed2(add(goodsTotal, posted?.goodsCost || 0)),
      brokerTotal: toFixed2(add(brokerTotal, posted?.brokerageCost || 0)),
      expensesTotal: toFixed2(add(expensesTotal, posted?.otherExpenses || 0)),
      bardanaConsumedCost: toFixed2(add(bardanaConsumedCost, posted?.internalBardanaCost || 0)),
      totalCost: toFixed2(add(totalCost, posted?.tripCost || 0)),
      externalPaid: toFixed2(add(externalPaid, posted?.externalPaid || 0)),
      externalPayable: toFixed2(externalPayable),
    };
  }, [draft, stockItems, warehouseLotsMap, isEdit, existingTrip, additionDate, editAuth]);

  const updateGoodLine = (idx, patch) => {
    setDraft((prev) => {
      if (isEdit && prev.goods[idx]?.id && !editAuth) return prev;
      const goods = [...prev.goods];
      goods[idx] = { ...goods[idx], ...patch };
      return { ...prev, goods };
    });
  };

  const addSameSupplierLine = (sourceLine) => {
    setDraft((prev) => ({
      ...prev,
      goods: [
        ...prev.goods,
        {
          ...createEmptyGoodLine(units[0]),
          supplierId: sourceLine.supplierId,
        },
      ],
    }));
  };

  const updateExpenseLine = (idx, patch) => {
    setDraft((prev) => {
      if (isEdit && prev.expenses[idx]?.id && !editAuth) return prev;
      const expenses = [...prev.expenses];
      expenses[idx] = { ...expenses[idx], ...patch };
      return { ...prev, expenses };
    });
  };

  const updateBardanaLine = (idx, patch) => {
    setDraft((prev) => {
      if (isEdit && prev.bardanaItems[idx]?.id) return prev;
      const bardanaItems = [...prev.bardanaItems];
      bardanaItems[idx] = { ...bardanaItems[idx], ...patch };
      return { ...prev, bardanaItems };
    });
  };

  const validateStep = (idx) => {
    setErrorMsg('');
    if (isEdit && idx === 2) {
      if (existingTrip.status === 'Closed') { setErrorMsg('Closed trips cannot be edited.'); return false; }
      if (!additionDate || additionDate < draft.date || additionDate > todayKarachi()) { setErrorMsg('New entries posting date must be between registration and today.'); return false; }
      if (!draft.truck.trim() || !draft.from.trim() || !draft.to.trim()) {
        setErrorMsg('Truck registration, origin city and destination city are required.');
        return false;
      }
      if (!/^[0-9]{0,11}$/.test(draft.driverPhone || '')) {
        setErrorMsg('Driver phone must contain at most 11 digits.');
        return false;
      }
      return true;
    }
    if (idx === 0) {
      if (!draft.goods.length) {
        if (isStoreDispatch) return true;
        setErrorMsg('Add at least one commodity purchase line.');
        return false;
      }
      for (let i = 0; i < draft.goods.length; i += 1) {
        const g = draft.goods[i];
        if (isEdit && g.id) continue;
        const qty = Number(hasWeightInput(g) ? g.inputWeightKg : g.entryQty);
        const rate = Number(g.entryRate);
        if (
          !String(g.commodity || '').trim() ||
          !Number.isFinite(qty) ||
          qty <= 0 ||
          !Number.isFinite(rate) ||
          rate < 0
        ) {
          setErrorMsg(`Line #${i + 1}: Enter commodity name, positive purchased weight, and valid rate.`);
          return false;
        }
        if (hasWeightInput(g)) {
          const unit = units.find((u) => u.name === g.entryUnit && u.active !== false);
          if (!unit || !D(unit.kgPerUnit).eq(g.kgPerUnit)) {
            setErrorMsg(`Line #${i + 1}: Select a valid measurement unit with the current KG factor.`);
            return false;
          }
          try { resolveWeightPreview({...g, brokerageRatePerKg: '0'}); } catch (err) {
            setErrorMsg(`Line #${i + 1}: ${err.message}`);
            return false;
          }
        }
        const calc = calcPurchaseLine(g);
        const paid = g.payMode === 'full' ? D(calc.purchaseAmount) : round2(g.paidAmount || 0);
        if (paid.lt(0) || (!(isEdit && g.id) && paid.gt(calc.purchaseAmount))) {
          setErrorMsg(`Line #${i + 1}: Paid amount cannot exceed purchase amount.`);
          return false;
        }
        if (sub(calc.purchaseAmount, paid).gt(0) && !g.supplierId) {
          setErrorMsg(
            `Line #${i + 1}: Named supplier is required for unpaid or partial purchases.`
          );
          return false;
        }
        if (paid.gt(0) && !g.paymentAccount) {
          setErrorMsg(`Line #${i + 1}: Select cash/bank account for supplier payment.`);
          return false;
        }
      }
    }

    if (idx === 1) {
      for (let i = 0; i < draft.goods.length; i += 1) {
        const g = draft.goods[i];
        if (isEdit && g.id) continue;
        const calc = calcPurchaseLine(g);
        try {
          resolveBrokeragePreview(g, calc.weightKg);
        } catch (err) {
          setErrorMsg(`Brokerage line #${i + 1}: ${err.message}`);
          return false;
        }
        if (D(calc.brokerageAmount).gt(0) && !g.brokerId) {
          setErrorMsg(`Brokerage line #${i + 1}: Select a broker when brokerage > 0.`);
          return false;
        }
        const bpaid =
          g.brokerPayMode === 'full' ? D(calc.brokerageAmount) : round2(g.brokerPaidAmount || 0);
        if (bpaid.lt(0) || bpaid.gt(calc.brokerageAmount)) {
          setErrorMsg(`Brokerage line #${i + 1}: Paid amount cannot exceed brokerage.`);
          return false;
        }
        if (bpaid.gt(0) && !g.brokerPaymentAccount) {
          setErrorMsg(`Brokerage line #${i + 1}: Select cash/bank account for broker payment.`);
          return false;
        }
      }
    }

    if (idx === 2) {
      if (autoStoreLoad && !storeReceiptLoad) {
        setErrorMsg('Complete Step 01 purchase quantities and measurement units before receiving stock at store.');
        return false;
      }
      if (canEditLoad && (autoStoreLoad || loadChanged) && (!validTripLoad(registeredUnitId, registeredQuantity) || !units.some(u => u.id === registeredUnitId))) {
        setErrorMsg('Select a measurement unit and enter a positive trip quantity (up to 6 decimals).');
        return false;
      }
      if (!draft.truck.trim() || !draft.from.trim() || !draft.to.trim() || !draft.date) {
        setErrorMsg(
          'Registration date, truck registration, origin city, and destination city are required.'
        );
        return false;
      }
      if (!/^[0-9]{0,11}$/.test(draft.driverPhone || '')) {
        setErrorMsg('Driver phone must contain at most 11 digits.');
        return false;
      }
      if (draft.position === 'At Store' && !validContactPhone(draft.storePhone || '')) {
        setErrorMsg('Store contact must contain at most 11 digits.');
        return false;
      }
      if (draft.position === 'At Store' && !draft.storeName.trim()) {
        setErrorMsg('Enter holding store name.');
        return false;
      }
      if (draft.position === 'Direct Dispatch' && (!draft.dispatchDate || !draft.dispatchTime)) {
        setErrorMsg('Enter actual departure date and time for Direct Dispatch.');
        return false;
      }
    }

    if (idx === 3) {
      for (let i = 0; i < draft.expenses.length; i += 1) {
        const ex = draft.expenses[i];
        if (isEdit && ex.id) continue;
        const amt = round2(ex.amount || 0);
        if (amt.lte(0)) {
          setErrorMsg(`Expense #${i + 1}: Amount must be greater than zero.`);
          return false;
        }
        const paid = ex.payMode === 'full' ? amt : round2(ex.paidAmount || 0);
        if (paid.lt(0) || paid.gt(amt)) {
          setErrorMsg(`Expense #${i + 1}: Paid amount cannot exceed expense amount.`);
          return false;
        }
        if (sub(amt, paid).gt(0) && !ex.partyId) {
          setErrorMsg(`Expense #${i + 1}: Named party is required for unpaid or partial expense.`);
          return false;
        }
        if (paid.gt(0) && !ex.paymentAccount) {
          setErrorMsg(`Expense #${i + 1}: Select cash/bank account for expense payment.`);
          return false;
        }
      }
    }

    if (idx === 4) {
      const requestedByItem = new Map();
      for (let i = 0; i < draft.bardanaItems.length; i += 1) {
        const b = draft.bardanaItems[i];
        if (isEdit && b.id) continue;
        const sent = Number(b.sent || 0);
        const used = Number(b.used || 0);
        const back = Number(b.back || 0);
        if (!b.itemId && sent === 0) continue;
        if (
          !b.itemId ||
          !Number.isInteger(sent) ||
          sent <= 0 ||
          !Number.isInteger(used) ||
          used < 0 ||
          !Number.isInteger(back) ||
          back < 0
        ) {
          setErrorMsg(`Bardana line #${i + 1}: Select item and enter whole piece quantities.`);
          return false;
        }
        if (used + back > sent) {
          setErrorMsg(`Bardana line #${i + 1}: Consumed + returned cannot exceed issued quantity.`);
          return false;
        }
        requestedByItem.set(b.itemId, (requestedByItem.get(b.itemId) || 0) + sent);
      }
      for (const [itemId, totalSent] of requestedByItem.entries()) {
        const item = stockItems.find((x) => x.id === itemId);
        if (!item || totalSent > item.availableQty) {
          setErrorMsg(
            `Insufficient eligible warehouse stock for ${item?.name || 'selected item'}.`
          );
          return false;
        }
      }
    }

    return true;
  };

  const goNext = () => {
    if (!validateStep(stepIndex)) return;
    setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
  };

  const handleSaveTrip = () => {
    if (saveMutation.isPending) return;
    for (let i = 0; i < STEPS.length - 1; i += 1) {
      if (!validateStep(i)) {
        setStepIndex(i);
        return;
      }
    }

    const payload = {
      ...draft,
      // Save the same auto-filled At Store values shown in Step 03 / Summary.
      loadUnitId: registeredUnitId,
      loadQuantity: registeredQuantity,
      goods: draft.goods.filter(g => !isEdit || !g.id).map((g) => {
        const calc = calcPurchaseLine(g);
        const paidAmount =
          g.payMode === 'full'
            ? calc.purchaseAmount
            : g.payMode === 'unpaid'
              ? '0.00'
              : toFixed2(g.paidAmount || 0);
        const brokerPaidAmount =
          g.brokerPayMode === 'full'
            ? calc.brokerageAmount
            : g.brokerPayMode === 'unpaid'
              ? '0.00'
              : toFixed2(g.brokerPaidAmount || 0);
        return {
          ...g,
          paidAmount,
          brokerPaidAmount,
        };
      }),
      expenses: draft.expenses.filter(ex => !isEdit || !ex.id).map((ex) => ({
        ...ex,
        paidAmount:
          ex.payMode === 'full'
            ? toFixed2(ex.amount || 0)
            : ex.payMode === 'unpaid'
              ? '0.00'
              : toFixed2(ex.paidAmount || 0),
      })),
      bardanaItems: draft.bardanaItems.filter(b => !isEdit || !b.id),
    };

    try {
      const prepared = buildTripCreatePayload(payload, units, liquidityAccounts, createRequestKey);
      if (isEdit) {
        const { goods, expenses, bardanaItems } = prepared;
        const goodsEdits = [];
        const brokerageEdits = [];
        const expenseEdits = [];

        if (editAuth?.username && editAuth?.password) {
          for (const g of draft.goods) {
            if (!g.id) continue;
            const orig = (existingTrip.goods || []).find((og) => og.id === g.id);
            if (!orig) continue;
            const rateChanged = String(g.entryRate ?? '') !== '' && !D(g.entryRate).eq(D(orig.entryRate ?? orig.entry_rate ?? 0));
            const qtyChanged = g.inputWeightKg != null && g.inputWeightKg !== ''
              ? String(orig.inputWeightKg ?? orig.input_weight_kg ?? '') !== String(g.inputWeightKg)
              : !D(g.entryQty || 0).eq(D(orig.entryQty ?? orig.entry_qty ?? 0));
            const resolvedUnitId = g.unitId || units.find((u) => u.name === g.entryUnit)?.id || '';
            const unitChanged =
              (resolvedUnitId && String(resolvedUnitId) !== String(orig.unit_id || '')) ||
              String(g.entryUnit || '') !== String(orig.entryUnit || orig.unit_label_snapshot || '');
            if (rateChanged || qtyChanged || unitChanged) {
              const useWeight = g.inputWeightKg != null && g.inputWeightKg !== '';
              goodsEdits.push({
                id: g.id,
                ...(resolvedUnitId ? { unitId: resolvedUnitId } : {}),
                ...(useWeight ? { inputWeightKg: g.inputWeightKg } : { entryQty: g.entryQty }),
                entryRate: g.entryRate,
              });
            }
            if (g.brokerObId) {
              const nextManual = g.brokerageMethod === 'MANUAL' ? g.brokerageManualAmount : null;
              const nextRate = g.brokerageMethod === 'MANUAL' ? '0' : g.brokerageRatePerKg;
              const origMethod = orig.brokerageMethod || (orig.brokerageManualAmount != null ? 'MANUAL' : 'PER_KG');
              const origAmt = orig.brokerageAmount ?? '0';
              const brkChanged =
                g.brokerageMethod !== origMethod ||
                (nextManual != null && !D(nextManual || 0).eq(D(orig.brokerageManualAmount ?? origAmt))) ||
                (nextManual == null && !D(nextRate || 0).eq(D(orig.brokerageRatePerKg ?? 0)));
              if (brkChanged) {
                brokerageEdits.push({
                  id: g.brokerObId,
                  brokerageMethod: g.brokerageMethod === 'MANUAL' ? 'MANUAL' : 'PER_KG',
                  ...(g.brokerageMethod === 'MANUAL'
                    ? { brokerageManualAmount: nextManual }
                    : { brokerageRatePerKg: nextRate }),
                });
              }
            }
          }
          for (const ex of draft.expenses) {
            if (!ex.id) continue;
            const orig = (existingTrip.expenses || []).find((oe) => oe.id === ex.id);
            if (!orig) continue;
            if (!D(ex.amount || 0).eq(D(orig.amount || 0))) {
              expenseEdits.push({ id: ex.id, amount: ex.amount });
            }
          }
        }

        const hasRevisions = goodsEdits.length || brokerageEdits.length || expenseEdits.length;
        saveMutation.mutate({
          truckRegistration: draft.truck.trim(), originCity: draft.from.trim(), destinationCity: draft.to.trim(),
          driver: draft.driver || '', driverPhone: draft.driverPhone || '', notes: draft.notes || '',
          rdPartyId: draft.rdId || null, rdAllocations: prepared.rdAllocations || [], version: existingTrip.version,
          ...(canEditLoad && loadChanged && prepared.tripLoad ? { tripLoad: prepared.tripLoad } : {}),
          idempotencyKey: createRequestKey,
          ...(goods.length || expenses.length || bardanaItems.length ? { additions: { effectiveDate: additionDate, goods, expenses, bardanaItems } } : {}),
          ...(hasRevisions
            ? {
                revisionPayload: {
                  credentials: { username: editAuth.username, password: editAuth.password },
                  goodsEdits,
                  brokerageEdits,
                  expenseEdits,
                },
              }
            : {}),
        });
      } else saveMutation.mutate(prepared);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const displayTripId = isEdit ? (existingTrip.code || existingTrip.display_code || 'Trip') : nextId || 'TRP-NEW';

  return (
    <div className="space-y-4" data-enter-navigation="on">
      <PageHeader
        title={isEdit ? `Edit Trip — ${displayTripId}` : `Add Trip — ${displayTripId}`}
        description="Complete commodity purchase, brokerage, dispatch details, direct expenses, and Bardana usage."
        actions={
          <Button variant="default" onClick={() => setCancelConfirmOpen(true)}>
            Cancel
          </Button>
        }
      />

      {/* 6-step navigation bar */}
      <div className="flex gap-1.5 overflow-x-auto bg-[var(--erp-surface)] border border-[var(--erp-border)] rounded-[8px] p-1.5">
        {STEPS.map((s, idx) => {
          const active = idx === stepIndex;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => {
                if (idx <= stepIndex || validateStep(stepIndex)) {
                  setErrorMsg('');
                  setStepIndex(idx);
                }
              }}
              className={cn(
                'flex-1 min-w-[130px] text-left rounded-[6px] px-3 py-2 transition-colors cursor-pointer border',
                active
                  ? 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)] border-[#c9d9ed]'
                  : 'bg-[#f6f8f9] text-[#58666f] border-transparent hover:bg-[#edf2f7]'
              )}
            >
              <span
                className={cn(
                  'block text-[10px] font-semibold mb-0.5',
                  active ? 'text-[var(--erp-primary)]' : 'text-[#89969d]'
                )}
              >
                STEP {s.num}
              </span>
              <span className="block text-[12px] font-semibold truncate">{s.title}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[6px] border border-[#f2d3d3] bg-[var(--erp-danger-soft)] px-4 py-2.5 text-[12.5px] font-medium text-[var(--erp-danger)]"
        >
          {errorMsg}
        </div>
      )}

      {isEdit && (
        <p className="text-[12px] text-[var(--erp-muted)]">
          {editAuth
            ? 'Password unlocked: edit trip details, existing posted amounts/rates/brokerage/expenses, or add new lines, then click Save Trip Changes. Existing payments stay intact; any overpayment moves to Advance/Refund Receivable.'
            : 'Add and edit new commodity, brokerage, expense and Bardana lines, then Save Trip Changes. Existing posted entries are read-only. Editing or deleting those entries requires a separate accounting correction workflow.'}
        </p>
      )}

      {/* STEP 1: Supplier & Commodity */}
      {stepIndex === 0 && (
        <SectionPanel
          title="01 — Supplier & Commodity Purchase"
          subtitle={
            isStoreDispatch
              ? 'Linked to the original At Store purchase. Edit RD, notes, or add trip expenses on the other steps.'
              : 'Enter total purchased weight in KG and rate per selected unit. Equivalent units and amount are calculated automatically.'
          }
          actions={
            !isStoreDispatch && (
              <Button
                variant="primary"
                disabled={isEdit && existingTrip.status === 'Closed'}
                size="sm"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    goods: [...prev.goods, createEmptyGoodLine(units[0])],
                  }))
                }
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Commodity Line</span>
              </Button>
            )
          }
        >
          {isStoreDispatch && !draft.goods.length ? (
            <div className="rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd] p-4 space-y-3 text-[12.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--erp-ink)]">
                    Store Dispatch · {existingTrip.storeDispatch.dispatchCode}
                  </div>
                  <div className="text-[var(--erp-muted)]">
                    Source purchase remains on <strong>{existingTrip.storeDispatch.sourceTripCode}</strong> (no duplicate supplier bill on this truck).
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={() => navigate(`/trips/${existingTrip.storeDispatch.sourceTripId}`)}
                >
                  View {existingTrip.storeDispatch.sourceTripCode}
                </Button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-[var(--erp-border)]">
                <div>
                  <div className="text-[11px] text-[var(--erp-muted)]">Store</div>
                  <div className="font-medium">{existingTrip.storeDispatch.storeName}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--erp-muted)]">Commodity / Variety</div>
                  <div className="font-medium">
                    {existingTrip.storeDispatch.commodity}
                    {existingTrip.storeDispatch.variety ? ` (${existingTrip.storeDispatch.variety})` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--erp-muted)]">Lot No / Load</div>
                  <div className="font-medium">
                    {existingTrip.storeDispatch.lotNumber || '—'} ·{' '}
                    {existingTrip.storeDispatch.actualLoadedBags} Bags ({existingTrip.storeDispatch.dispatchedWeightKg} KG)
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--erp-muted)]">Allocated Cost</div>
                  <div className="font-medium tabular-nums">
                    Rs. {formatPkr(add(existingTrip.storeDispatch.allocatedMaterialCost, existingTrip.storeDispatch.allocatedOverheadCost))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
          <div className="space-y-4">
            {draft.goods.map((g, idx) => {
              const calc = calcPurchaseLine(g);
              const paid =
                g.payMode === 'full' ? D(calc.purchaseAmount) : round2(g.paidAmount || 0);
              const goodsOverpaid = paid.lt(0) || paid.gt(calc.purchaseAmount);
              const rawDue = sub(calc.purchaseAmount, paid);
              const due = rawDue.lt(0) ? D(0) : rawDue;

              return (
                <fieldset
                  disabled={isEdit && ((!editAuth && Boolean(g.id)) || existingTrip.status === 'Closed')}
                  key={g.localKey}
                  className="rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd] p-4 space-y-3"
                >
                    {isEdit && g.id && <legend className="px-2 text-[11px] text-[var(--erp-muted)]">{editAuth ? 'Posted entry (Unlocked — editable)' : 'Posted entry'}</legend>}
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[13px] text-[var(--erp-ink)]">
                      Commodity Line #{idx + 1}
                    </strong>
                    <div className="flex items-center gap-2">
                      {g.supplierId && (
                        <Button size="sm" onClick={() => addSameSupplierLine(g)}>
                          + Same Supplier Item
                        </Button>
                      )}
                      {draft.goods.length > 1 && (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              goods: prev.goods.filter((line, i) => i !== idx || (isEdit && line.id)),
                            }))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <Label>Supplier {due.gt(0) ? '*' : '(optional if paid in full)'}</Label>
                      <PartySelectWithCreate
                        role="Supplier"
                        value={g.supplierId}
                        onChange={(id) => updateGoodLine(idx, { supplierId: id })}
                        placeholder="Select supplier..."
                      />
                    </div>
                    <div>
                      <Label>Commodity *</Label>
                      <Input
                        value={g.commodity}
                        onChange={(e) => updateGoodLine(idx, { commodity: e.target.value })}
                        placeholder="e.g. Potato (Red), Onion"
                      />
                    </div>
                    <div>
                      <Label>Variety</Label>
                      <Input value={g.variety || ''} maxLength={120} onChange={(e) => updateGoodLine(idx, { variety: e.target.value })} placeholder="e.g. Red / White" />
                    </div>
                    <div>
                      <Label>Lot No.</Label>
                      <Input value={g.lotNumber || ''} maxLength={80} onChange={(e) => updateGoodLine(idx, { lotNumber: e.target.value })} placeholder="Enter lot no." />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label>Supplier Bill Ref</Label>
                      <Input value={g.billRef || ''} onChange={(e) => updateGoodLine(idx, { billRef: e.target.value })} />
                    </div>
                    <div>
                      <Label>Purchase Mode</Label>
                      <Select disabled={isEdit && Boolean(g.id)} value={g.purchaseMode || (hasWeightInput(g) ? 'WEIGHT' : 'BAGS')} onChange={(e) => {
                        const mode = e.target.value;
                        const unit = mode === 'BAGS' ? units.find(u => u.active !== false && u.unit_kind === 'BAG') : units.find(u => u.active !== false && u.unit_kind === 'KG');
                        if (!unit) { setErrorMsg('Create an active measurement unit for this mode first.'); return; }
                        updateGoodLine(idx, { purchaseMode: mode, inputWeightKg: mode === 'WEIGHT' ? '' : null, entryQty: '', entryRate: '', unitId: unit.id, entryUnit: unit.name, kgPerUnit: unit.kgPerUnit });
                      }}>
                        <option value="WEIGHT">Weight</option>
                        <option value="BAGS">Bags</option>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    <div>
                      <Label>{hasWeightInput(g) ? 'Total Weight (KG) *' : 'Total Bags *'}</Label>
                      <Input
                        type="number"
                        min="0.000001"
                        step="0.000001"
                        value={isEdit && g.id ? compactPurchaseDecimal(hasWeightInput(g) ? g.inputWeightKg : g.entryQty) : (hasWeightInput(g) ? g.inputWeightKg : g.entryQty)}
                        onChange={(e) => updateGoodLine(idx, hasWeightInput(g) ? { inputWeightKg: e.target.value } : { entryQty: e.target.value })}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <Label>Measurement Unit</Label>
                      <Select
                        value={g.entryUnit}
                        onChange={(e) => {
                          const u = units.find((x) => x.name === e.target.value);
                          updateGoodLine(idx, {
                            unitId: u ? u.id : '',
                            entryUnit: e.target.value,
                            kgPerUnit: u ? u.kgPerUnit : 1,
                          });
                        }}
                      >
                        {units.filter(u => (g.purchaseMode || (hasWeightInput(g) ? 'WEIGHT' : 'BAGS')) !== 'BAGS' || u.unit_kind === 'BAG').map((u) => (
                          <option key={u.id} value={u.name}>
                            {u.name} ({compactPurchaseDecimal(u.kgPerUnit)} KG)
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Rate / {g.entryUnit} *</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={isEdit && g.id && !editAuth ? formatPostedRate(g.entryRate) : g.entryRate}
                        title={isEdit && g.id ? compactPurchaseDecimal(g.entryRate) : undefined}
                        onChange={(e) => updateGoodLine(idx, { entryRate: e.target.value })}
                        placeholder="0.00"
                      />
                    </div>
                    <div>
                      <Label>{hasWeightInput(g) ? 'Equivalent Quantity' : 'Converted Weight'}</Label>
                      <Input value={hasWeightInput(g) ? D(calc.equivalentUnitsDisplay || 0).toFixed(2) : `${compactPurchaseDecimal(calc.weightKg)} KG`} readOnly />
                    </div>
                    <div>
                      <Label>Purchase Amount (PKR)</Label>
                      <Input value={formatPkr(calc.purchaseAmount)} readOnly />
                    </div>
                  </div>

                  {/* Staged supplier payment */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[var(--erp-border)]">
                    <div>
                      <Label>Supplier Payment</Label>
                      <Select
                        value={g.payMode}
                        onChange={(e) => {
                          const mode = e.target.value;
                          updateGoodLine(idx, {
                            payMode: mode,
                            paidAmount:
                              mode === 'full'
                                ? calc.purchaseAmount
                                : mode === 'unpaid'
                                  ? '0.00'
                                  : g.paidAmount,
                          });
                        }}
                      >
                        <option value="unpaid">Unpaid (Credit)</option>
                        <option value="partial">Partial Payment</option>
                        <option value="full">Paid in Full</option>
                      </Select>
                    </div>
                    <div>
                      <Label>Paid Amount (PKR)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          g.payMode === 'full'
                            ? calc.purchaseAmount
                            : g.payMode === 'unpaid'
                              ? '0.00'
                              : g.paidAmount
                        }
                        readOnly={g.payMode !== 'partial'}
                        onChange={(e) => updateGoodLine(idx, { paidAmount: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Cash / Bank Account</Label>
                      <Select
                        value={g.paymentAccount}
                        disabled={g.payMode === 'unpaid'}
                        onChange={(e) => updateGoodLine(idx, { paymentAccount: e.target.value })}
                      >
                        <option value="">Select account...</option>
                        {liquidityAccounts.map((acc) => (
                          <option key={acc.id} value={acc.label}>
                            {acc.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Remaining Payable</Label>
                      <Input value={`Rs. ${formatPkr(due)}`} readOnly />
                      {goodsOverpaid && (
                        isEdit && g.id && editAuth && paid.gt(calc.purchaseAmount) ? (
                          <p className="text-[11px] text-[#b45309] font-medium mt-1">
                            Overpayment of Rs. {formatPkr(sub(paid, calc.purchaseAmount))} will move to
                            Advance / Refund Receivable (ADV-xxxxx) on save.
                          </p>
                        ) : (
                          <p className="text-[11px] text-[var(--erp-danger)] font-medium mt-1">
                            Paid amount cannot exceed purchase amount (Rs.{' '}
                            {formatPkr(calc.purchaseAmount)}).
                          </p>
                        )
                      )}
                    </div>
                  </div>
                </fieldset>
              );
            })}
          </div>
          )}
        </SectionPanel>
      )}

      {/* STEP 2: Brokerage */}
      {stepIndex === 1 && (
        <SectionPanel
          title="02 — Brokerage"
          subtitle="Enter the agreed commission manually or calculate it per KG. For no brokerage, use Per KG with rate 0."
        >
          <div className="space-y-4">
            {draft.goods.map((g, idx) => {
              const calc = calcPurchaseLine(g);
              const bpaid =
                g.brokerPayMode === 'full'
                  ? D(calc.brokerageAmount)
                  : round2(g.brokerPaidAmount || 0);
              const brokerOverpaid = bpaid.lt(0) || bpaid.gt(calc.brokerageAmount);
              const rawBdue = sub(calc.brokerageAmount, bpaid);
              const bdue = rawBdue.lt(0) ? D(0) : rawBdue;

              return (
                <fieldset
                  disabled={isEdit && ((!editAuth && Boolean(g.id)) || existingTrip.status === 'Closed')}
                  key={g.localKey}
                  className="rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd] p-4 space-y-3"
                >
                    {isEdit && g.id && <legend className="px-2 text-[11px] text-[var(--erp-muted)]">{editAuth ? 'Posted entry (Unlocked — editable)' : 'Posted entry'}</legend>}
                  <div className="flex items-center justify-between">
                    <strong className="text-[13px] text-[var(--erp-ink)]">
                      Line #{idx + 1}: {g.commodity || 'Commodity'} ({compactPurchaseDecimal(calc.weightKg)} KG)
                    </strong>
                    <span className="text-[12px] font-semibold text-[var(--erp-primary-hover)]">
                      Brokerage: Rs. {formatPkr(calc.brokerageAmount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div>
                      <Label>
                        Broker {D(calc.brokerageAmount).gt(0) ? '*' : '(optional if 0)'}
                      </Label>
                      <PartySelectWithCreate
                        role="Broker"
                        value={g.brokerId}
                        onChange={(id) => updateGoodLine(idx, { brokerId: id })}
                        placeholder="Select broker..."
                      />
                    </div>
                    <div>
                      <Label>Brokerage Method</Label>
                      <Select
                        value={isManualBrokerage(g) ? 'MANUAL' : 'PER_KG'}
                        onChange={(e) => updateGoodLine(idx, brokerageModePatch(e.target.value))}
                      >
                        <option value="PER_KG">Per KG</option>
                        <option value="MANUAL">Manual Amount</option>
                      </Select>
                    </div>
                    <div>
                      {isManualBrokerage(g) ? (
                        <>
                          <Label>Commission Amount (PKR)</Label>
                          <Input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={g.brokerageManualAmount ?? ''}
                            placeholder="Enter total commission"
                            onChange={(e) => updateGoodLine(idx, { brokerageManualAmount: e.target.value })}
                          />
                        </>
                      ) : (
                        <>
                          <Label>Brokerage / KG (PKR)</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.000001"
                            value={isEdit && g.id && !editAuth ? formatPostedRate(g.brokerageRatePerKg) : g.brokerageRatePerKg}
                            title={isEdit && g.id ? compactPurchaseDecimal(g.brokerageRatePerKg) : undefined}
                            onChange={(e) => updateGoodLine(idx, { brokerageRatePerKg: e.target.value })}
                          />
                        </>
                      )}
                    </div>
                    <div>
                      <Label>Total Brokerage (PKR)</Label>
                      <Input value={formatPkr(calc.brokerageAmount)} readOnly />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[var(--erp-border)]">
                    <div>
                      <Label>Broker Payment</Label>
                      <Select
                        value={g.brokerPayMode}
                        onChange={(e) => {
                          const mode = e.target.value;
                          updateGoodLine(idx, {
                            brokerPayMode: mode,
                            brokerPaidAmount:
                              mode === 'full'
                                ? calc.brokerageAmount
                                : mode === 'unpaid'
                                  ? '0.00'
                                  : g.brokerPaidAmount,
                          });
                        }}
                      >
                        <option value="unpaid">Unpaid</option>
                        <option value="partial">Partial</option>
                        <option value="full">Paid in Full</option>
                      </Select>
                    </div>
                    <div>
                      <Label>Paid Amount (PKR)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          g.brokerPayMode === 'full'
                            ? calc.brokerageAmount
                            : g.brokerPayMode === 'unpaid'
                              ? '0.00'
                              : g.brokerPaidAmount
                        }
                        readOnly={g.brokerPayMode !== 'partial'}
                        onChange={(e) => updateGoodLine(idx, { brokerPaidAmount: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Cash / Bank Account</Label>
                      <Select
                        value={g.brokerPaymentAccount}
                        disabled={g.brokerPayMode === 'unpaid'}
                        onChange={(e) =>
                          updateGoodLine(idx, { brokerPaymentAccount: e.target.value })
                        }
                      >
                        <option value="">Select account...</option>
                        {liquidityAccounts.map((acc) => (
                          <option key={acc.id} value={acc.label}>
                            {acc.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Broker Payable</Label>
                      <Input value={`Rs. ${formatPkr(bdue)}`} readOnly />
                      {brokerOverpaid && (
                        <p className="text-[11px] text-[var(--erp-danger)] font-medium mt-1">
                          Paid amount cannot exceed brokerage (Rs. {formatPkr(calc.brokerageAmount)}
                          ).
                        </p>
                      )}
                    </div>
                  </div>
                </fieldset>
              );
            })}
          </div>
        </SectionPanel>
      )}

      {/* STEP 3: Trip Information */}
      {stepIndex === 2 && (
        <SectionPanel
          title="03 — Trip Information & Initial Position"
          subtitle="Specify truck, route, RD account, and whether the trip is held at store or directly dispatched."
        >
          <div className="space-y-4">
            {/* Position cards matching V33 .trip23-choice */}
            <fieldset disabled={isEdit} className="m-0 min-w-0 border-0 p-0 space-y-4">
            <div>
              <Label>Initial Truck Position *</Label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1">
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, position: 'At Store' }))}
                  className={cn(
                    'text-left p-4 rounded-[8px] border transition-colors cursor-pointer',
                    draft.position === 'At Store'
                      ? 'bg-[var(--erp-selection)] border-[var(--erp-primary)] ring-1 ring-[var(--erp-primary)]'
                      : 'bg-[var(--erp-surface)] border-[var(--erp-border)] hover:bg-[#f8fafc]'
                  )}
                >
                  <div className="font-semibold text-[13px] text-[var(--erp-ink)]">
                    At Store / Holding
                  </div>
                  <div className="text-[12px] text-[var(--erp-muted)] mt-1">
                    Commodity is held at a local store or cold storage before departure.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, position: 'Direct Dispatch' }))}
                  className={cn(
                    'text-left p-4 rounded-[8px] border transition-colors cursor-pointer',
                    draft.position === 'Direct Dispatch'
                      ? 'bg-[var(--erp-selection)] border-[var(--erp-primary)] ring-1 ring-[var(--erp-primary)]'
                      : 'bg-[var(--erp-surface)] border-[var(--erp-border)] hover:bg-[#f8fafc]'
                  )}
                >
                  <div className="font-semibold text-[13px] text-[var(--erp-ink)]">
                    Direct Dispatch
                  </div>
                  <div className="text-[12px] text-[var(--erp-muted)] mt-1">
                    Truck has departed immediately with actual departure date and time.
                  </div>
                </button>
              </div>
            </div>

            {draft.position === 'At Store' ? (
              <div className="space-y-3 p-4 rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd]">
                <div>
                  <Label>Select Saved Store</Label>
                  <div className="flex items-center gap-2">
                    <Select
                      value={
                        storesList.find(
                          (s) =>
                            s.name.toLowerCase().trim() === (draft.storeName || '').toLowerCase().trim() &&
                            (s.location || '').toLowerCase().trim() === (draft.storeLocation || '').toLowerCase().trim()
                        )?.id ||
                        storesList.find(
                          (s) => s.name.toLowerCase().trim() === (draft.storeName || '').toLowerCase().trim()
                        )?.id ||
                        ''
                      }
                      onChange={(e) => {
                        const selected = storesList.find((s) => s.id === e.target.value);
                        if (!selected) return;
                        setDraft((p) => ({
                          ...p,
                          storeName: selected.name || '',
                          storeLocation: selected.location || '',
                          storeOwner: selected.owner_name || '',
                          storePhone: selected.phone || '',
                        }));
                      }}
                    >
                      <option value="">Select store or type below...</option>
                      {storesList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}{s.location ? ` (${s.location})` : ''}{s.owner_name ? ` — ${s.owner_name}` : ''}
                        </option>
                      ))}
                    </Select>
                    <Button type="button" size="sm" onClick={() => setAddStoreOpen(true)}>
                      + Add
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <Label>Store Name *</Label>
                    <Input
                      value={draft.storeName}
                      onChange={(e) => setDraft((p) => ({ ...p, storeName: e.target.value }))}
                      placeholder="Cold store / godown name"
                    />
                  </div>
                  <div>
                    <Label>Store Owner</Label>
                    <Input
                      value={draft.storeOwner}
                      onChange={(e) => setDraft((p) => ({ ...p, storeOwner: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Label>Store Location</Label>
                    <Input
                      value={draft.storeLocation}
                      onChange={(e) => setDraft((p) => ({ ...p, storeLocation: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Label>Store Contact</Label>
                    <PhoneInput
                      value={draft.storePhone}
                      onValueChange={(storePhone) => setDraft((p) => ({ ...p, storePhone }))}
                    />
                  </div>
                </div>
                <AddStoreDialog
                  open={addStoreOpen}
                  onOpenChange={setAddStoreOpen}
                  onCreated={(store) => {
                    if (!store) return;
                    setDraft((p) => ({
                      ...p,
                      storeName: store.name || '',
                      storeLocation: store.location || '',
                      storeOwner: store.owner_name || '',
                      storePhone: store.phone || '',
                    }));
                  }}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd]">
                <div>
                  <Label>Actual Departure Date *</Label>
                  <Input
                    type="date"
                    value={draft.dispatchDate}
                    onChange={(e) => setDraft((p) => ({ ...p, dispatchDate: e.target.value }))}
                  />
                </div>
                <div>
                  <Label>Actual Departure Time *</Label>
                  <Input
                    type="time"
                    value={draft.dispatchTime}
                    onChange={(e) => setDraft((p) => ({ ...p, dispatchTime: e.target.value }))}
                  />
                </div>
              </div>
            )}
            </fieldset>

            <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <Label>Registration Date *</Label>
                <Input
                  type="date"
                  value={draft.date}
                  readOnly={lockRegistrationDate}
                  disabled={lockRegistrationDate}
                  onChange={(e) => {
                    if (!lockRegistrationDate) setDraft((p) => ({ ...p, date: e.target.value }));
                  }}
                />
              </div>
              {isEdit && <div>
                <Label>New Entries Posting Date *</Label>
                <Input type="date" value={additionDate} min={draft.date} max={todayKarachi()} onChange={e => setAdditionDate(e.target.value)} />
              </div>}
              <div>
                <Label>Truck Registration *</Label>
                <Input
                  value={draft.truck}
                  onChange={(e) => setDraft((p) => ({ ...p, truck: e.target.value }))}
                  placeholder="e.g. LES-4412"
                />
              </div>
              <div>
                <Label>Origin City *</Label>
                <Input
                  value={draft.from}
                  onChange={(e) => setDraft((p) => ({ ...p, from: e.target.value }))}
                  placeholder="e.g. Multan"
                />
              </div>
              <div>
                <Label>Destination City *</Label>
                <Input
                  value={draft.to}
                  onChange={(e) => setDraft((p) => ({ ...p, to: e.target.value }))}
                  placeholder="e.g. Karachi"
                />
              </div>
              <div>
                <Label>Driver Name</Label>
                <Input
                  value={draft.driver}
                  onChange={(e) => setDraft((p) => ({ ...p, driver: e.target.value }))}
                  placeholder="Optional"
                />
              </div>
              <div>
                <Label>Driver Phone</Label>
                <PhoneInput
                  value={draft.driverPhone || ''}
                  onValueChange={(driverPhone) => setDraft((p) => ({ ...p, driverPhone }))}
                  placeholder="03XXXXXXXXX"
                />
              </div>
            </div>

            <TripLoadFields prefix="registered-load" units={units} unitId={registeredUnitId} quantity={registeredQuantity}
              bagCount={draft.bagCount} bagsDisabled={!canEditLoad} savedLoad={existingTrip?.registered_load} disabled={!canEditLoad || autoStoreLoad} required={!isEdit}
              roundedPreview={!isEdit && !draft.loadManuallyEdited && !autoStoreLoad}
              onChange={({ unitId, quantity, bagCount }) => {
                setDraft(p => ({ ...p, ...(!autoStoreLoad ? { loadUnitId: unitId, loadQuantity: quantity, loadManuallyEdited: true } : {}), bagCount }));
              }} />
            {autoStoreLoad && (
              <p className="text-[11px] text-[var(--erp-muted)]">
                {storeReceiptLoad
                  ? `Auto-filled from Step 01 purchase (${storeReceiptLoad.weightKg} KG). To change this store receipt, edit the purchase quantity or unit in Step 01.`
                  : 'Complete Step 01 purchase quantities and units to automatically fill the store receipt.'}
              </p>
            )}

            <RdAllocationFields initialRdId={draft.rdId} value={draft.rdAllocations} disabled={isEdit && Boolean(existingTrip.sales?.length)}
              onChange={(rows) => setDraft(p => ({ ...p, rdAllocations: rows, rdId: rows[0]?.rdPartyId || '' }))} />
            {!draft.rdAllocations?.length && <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label>RD (Destination Selling Party)</Label>
                <fieldset disabled={isEdit && Boolean(existingTrip.sales?.length)} className="m-0 min-w-0 border-0 p-0">
                  <PartySelectWithCreate
                    role="Receiver"
                    value={draft.rdId}
                    onChange={(id) => setDraft((p) => ({ ...p, rdId: id }))}
                    placeholder="Select RD (required before Saafi Bikri)..."
                  />
                </fieldset>
              </div>
            </div>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label>Trip Notes</Label>
                <Input
                  value={draft.notes}
                  onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Optional remarks"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <Label>Trip ID</Label>
                <Input value={displayTripId} readOnly />
              </div>
            </div>
          </div>
        </SectionPanel>
      )}

      {/* STEP 4: Trip Expenses */}
      {stepIndex === 3 && (
        <SectionPanel
          title="04 — Direct Trip Expenses"
          subtitle="Add labour, selector, truck rent, and other direct trip costs. Do not enter general business overhead or own Bardana here."
          actions={
            <Button
              variant="primary"
              disabled={isEdit && existingTrip.status === 'Closed'}
              size="sm"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  expenses: [...prev.expenses, createEmptyExpenseLine()],
                }))
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Expense</span>
            </Button>
          }
        >
          {draft.expenses.length === 0 ? (
            <p className="text-[12.5px] text-[var(--erp-muted)] py-6 text-center">
              No direct trip expenses added yet. Click &quot;Add Expense&quot; or continue to
              Bardana Usage.
            </p>
          ) : (
            <div className="space-y-4">
              {draft.expenses.map((ex, idx) => {
                const amt = round2(ex.amount || 0);
                const paid = ex.payMode === 'full' ? amt : round2(ex.paidAmount || 0);
                const expOverpaid = paid.lt(0) || paid.gt(amt);
                const rawDue = sub(amt, paid);
                const due = rawDue.lt(0) ? D(0) : rawDue;

                return (
                  <fieldset
                    disabled={isEdit && ((!editAuth && Boolean(ex.id)) || existingTrip.status === 'Closed')}
                    key={ex.localKey}
                    className="rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd] p-4 space-y-3"
                  >
                    {isEdit && ex.id && <legend className="px-2 text-[11px] text-[var(--erp-muted)]">{editAuth ? 'Posted entry (Unlocked — editable)' : 'Posted entry'}</legend>}
                    <div className="flex items-center justify-between">
                      <strong className="text-[13px] text-[var(--erp-ink)]">
                        Expense #{idx + 1}
                      </strong>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            expenses: prev.expenses.filter((line, i) => i !== idx || (isEdit && line.id)),
                          }))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <div>
                        <Label>Expense Role / Type</Label>
                        <Select
                          value={EXPENSE_ROLE_OPTIONS.some((opt) => (opt.expenseType || opt.label) === ex.type) ? ex.type : (EXPENSE_ROLE_OPTIONS.find((opt) => opt.role === ex.role && opt.expenseType !== 'AllahoAkbar')?.label || ex.type)}
                          onChange={(e) => {
                            const opt = EXPENSE_ROLE_OPTIONS.find((r) => (r.expenseType || r.label) === e.target.value);
                            if (!opt) return;
                            const matchedStore =
                              opt.expenseType === 'Store Rent' && draft.position === 'At Store'
                                ? storesList.find(
                                    (s) =>
                                      s.name.toLowerCase().trim() === (draft.storeName || '').toLowerCase().trim() &&
                                      (s.location || '').toLowerCase().trim() === (draft.storeLocation || '').toLowerCase().trim()
                                  ) ||
                                  storesList.find(
                                    (s) => s.name.toLowerCase().trim() === (draft.storeName || '').toLowerCase().trim()
                                  )
                                : null;
                            updateExpenseLine(idx, {
                              role: opt.role,
                              type: opt.expenseType || opt.label,
                              partyId: matchedStore?.party_id || '',
                            });
                          }}
                        >
                          {EXPENSE_ROLE_OPTIONS.map((opt) => (
                            <option key={opt.expenseType || opt.label} value={opt.expenseType || opt.label}>
                              {opt.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label>Party {due.gt(0) ? '*' : '(optional if paid in full)'}</Label>
                        <PartySelectWithCreate
                          role={ex.role}
                          value={ex.partyId}
                          onChange={(id) => updateExpenseLine(idx, { partyId: id })}
                          placeholder="Select party..."
                        />
                      </div>
                      <div>
                        <Label>Amount (PKR) *</Label>
                        <Input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={ex.amount}
                          onChange={(e) => updateExpenseLine(idx, { amount: e.target.value })}
                          placeholder="0.00"
                        />
                      </div>
                      <div>
                        <Label>Details</Label>
                        <Input
                          value={ex.details}
                          onChange={(e) => updateExpenseLine(idx, { details: e.target.value })}
                          placeholder="Optional narration"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[var(--erp-border)]">
                      <div>
                        <Label>Payment Status</Label>
                        <Select
                          value={ex.payMode}
                          onChange={(e) =>
                            updateExpenseLine(idx, {
                              payMode: e.target.value,
                              paidAmount:
                                e.target.value === 'full'
                                  ? toFixed2(amt)
                                  : e.target.value === 'unpaid'
                                    ? '0.00'
                                    : ex.paidAmount,
                            })
                          }
                        >
                          <option value="unpaid">Unpaid</option>
                          <option value="partial">Partial</option>
                          <option value="full">Paid in Full</option>
                        </Select>
                      </div>
                      <div>
                        <Label>Paid Amount (PKR)</Label>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={
                            ex.payMode === 'full'
                              ? toFixed2(amt)
                              : ex.payMode === 'unpaid'
                                ? '0.00'
                                : ex.paidAmount
                          }
                          readOnly={ex.payMode !== 'partial'}
                          onChange={(e) => updateExpenseLine(idx, { paidAmount: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label>Cash / Bank Account</Label>
                        <Select
                          value={ex.paymentAccount}
                          disabled={ex.payMode === 'unpaid'}
                          onChange={(e) =>
                            updateExpenseLine(idx, { paymentAccount: e.target.value })
                          }
                        >
                          <option value="">Select account...</option>
                          {liquidityAccounts.map((acc) => (
                            <option key={acc.id} value={acc.label}>
                              {acc.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label>Payable</Label>
                        <Input value={`Rs. ${formatPkr(due)}`} readOnly />
                        {expOverpaid && (
                          <p className="text-[11px] text-[var(--erp-danger)] font-medium mt-1">
                            Paid amount cannot exceed expense (Rs. {formatPkr(amt)}).
                          </p>
                        )}
                      </div>
                    </div>
                  </fieldset>
                );
              })}
            </div>
          )}
        </SectionPanel>
      )}

      {/* STEP 5: Bardana Usage */}
      {stepIndex === 4 && (
        <SectionPanel
          title={isEdit ? "05 — Bardana Usage" : "05 — Bardana Usage (Staged Until Save)"}
          subtitle={isEdit ? "Review existing stock issues and add new Bardana entries." : "Allocate own Bardana from warehouse stock. Cancelling this wizard will not deduct inventory."}
          actions={
            <Button
              variant="primary"
              disabled={isEdit && existingTrip.status === 'Closed'}
              size="sm"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  bardanaItems: [...prev.bardanaItems, createEmptyBardanaLine()],
                }))
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Bardana Item</span>
            </Button>
          }
        >
          {draft.bardanaItems.length === 0 ? (
            <p className="text-[12.5px] text-[var(--erp-muted)] py-6 text-center">
              No Bardana items staged. Click &quot;Add Bardana Item&quot; to issue bags from
              warehouse stock, or continue to Cost Summary.
            </p>
          ) : (
            <div className="space-y-3">
              {draft.bardanaItems.map((b, idx) => {
                const item = stockItems.find((x) => x.id === b.itemId);
                const sent = Number(b.sent || 0);
                const used = Number(b.used || 0);
                const back = Number(b.back || 0);
                const pending = Math.max(0, sent - used - back);
                return (
                  <fieldset
                    disabled={isEdit && (Boolean(b.id) || existingTrip.status === 'Closed')}
                    key={b.localKey}
                    className="rounded-[8px] border border-[var(--erp-border)] bg-[#fafbfd] p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
                  >
                    {isEdit && b.id && <legend className="px-2 text-[11px] text-[var(--erp-muted)]">Posted entry</legend>}
                    <div className="md:col-span-2">
                      <Label>Bardana Item (Available)</Label>
                      <Select
                        value={b.itemId}
                        onChange={(e) => updateBardanaLine(idx, { itemId: e.target.value })}
                      >
                        <option value="">Select Bardana item...</option>
                        {stockItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} · {it.availableQty} pcs (Rs. {formatPkr(it.warehouseValue)})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Issued (pcs) *</Label>
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        value={b.sent}
                        onChange={(e) => updateBardanaLine(idx, { sent: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Consumed (pcs)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="1"
                        value={b.used}
                        onChange={(e) => updateBardanaLine(idx, { used: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Returned (pcs)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="1"
                        value={b.back}
                        onChange={(e) => updateBardanaLine(idx, { back: e.target.value })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11.5px] text-[var(--erp-muted)]">
                        <div>Avail: {item ? item.availableQty : '—'}</div>
                        <div>Pending: {pending}</div>
                      </div>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            bardanaItems: prev.bardanaItems.filter((line, i) => i !== idx || (isEdit && line.id)),
                          }))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </fieldset>
                );
              })}
            </div>
          )}
        </SectionPanel>
      )}

      {/* STEP 6: Cost Summary */}
      {stepIndex === 5 && (
        <SectionPanel
          title="06 — Trip Cost Summary"
          subtitle={isEdit ? "Review posted totals plus staged additions. New Bardana cost is estimated until posting." : "Review all staged costs, payments, and weights before registering the trip. Saafi Bikri is recorded separately after dispatch/arrival."}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[var(--erp-border)] overflow-hidden">
              <table className="w-full text-[12.5px] border-collapse tabular-nums">
                <tbody>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Commodity purchase</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      Rs. {formatPkr(summary.goodsTotal)}
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Brokerage</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      Rs. {formatPkr(summary.brokerTotal)}
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Direct trip expenses</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      Rs. {formatPkr(summary.expensesTotal)}
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">
                      Actual consumed Bardana (FIFO/FEFO)
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      Rs. {formatPkr(summary.bardanaConsumedCost)}
                    </td>
                  </tr>
                  <tr className="bg-[#edf2f7] font-semibold">
                    <td className="px-3.5 py-2.5">Total trip cost</td>
                    <td className="px-3.5 py-2.5 text-right">Rs. {formatPkr(summary.totalCost)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-[8px] border border-[var(--erp-border)] overflow-hidden">
              <table className="w-full text-[12.5px] border-collapse tabular-nums">
                <tbody>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Trip ID / Truck</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      {displayTripId} · {draft.truck || '—'}
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">
                      Total commodity weight
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      {Number(summary.totalWeightKg).toLocaleString('en-US', {
                        maximumFractionDigits: 2,
                      })}{' '}
                      KG
                    </td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Registered Load</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      {validTripLoad(registeredUnitId, registeredQuantity)
                        ? `${!isEdit && !draft.loadManuallyEdited ? formatOperationalQuantity(registeredQuantity) : registeredQuantity} × ${units.find((unit) => unit.id === registeredUnitId)?.name || existingTrip?.registered_load?.unitName || 'Unit'}`
                        : '—'}
                    </td>
                  </tr>
                  {isEdit && (existingTrip?.storeName || existingTrip?.storeReceivedBags != null) && (
                    <tr className="border-b border-[var(--erp-border)]">
                      <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Store Actual Bags</td>
                      <td className="px-3.5 py-2.5 text-right font-medium">
                        {existingTrip?.storeReceivedBags != null
                          ? `${Number(existingTrip.storeReceivedBags).toLocaleString('en-US')} Bags${
                              existingTrip.storeRemainingBags != null &&
                              existingTrip.storeRemainingBags !== existingTrip.storeReceivedBags
                                ? ` (${Number(existingTrip.storeRemainingBags).toLocaleString('en-US')} remaining)`
                                : ''
                            }`
                          : 'Uncounted'}
                      </td>
                    </tr>
                  )}
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">Initial position</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">{draft.position}</td>
                  </tr>
                  <tr className="border-b border-[var(--erp-border)]">
                    <td className="px-3.5 py-2.5 text-[var(--erp-muted)]">External paid</td>
                    <td className="px-3.5 py-2.5 text-right font-medium">
                      Rs. {formatPkr(summary.externalPaid)}
                    </td>
                  </tr>
                  <tr className="bg-[#fff8ed] font-semibold">
                    <td className="px-3.5 py-2.5">External payable</td>
                    <td className="px-3.5 py-2.5 text-right">
                      Rs. {formatPkr(summary.externalPayable)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </SectionPanel>
      )}

      {/* Wizard Footer Controls */}
      <div className="flex items-center justify-between gap-3 pt-2">
        <Button
          variant="default"
          disabled={stepIndex === 0}
          onClick={() => {
            setErrorMsg('');
            setStepIndex((i) => Math.max(0, i - 1));
          }}
        >
          Previous
        </Button>

        <div className="flex items-center gap-2">
          {stepIndex < STEPS.length - 1 ? (
            <Button variant="primary" data-enter-next="" onClick={goNext}>
              Next Step
            </Button>
          ) : (
            <Button variant="primary" onClick={handleSaveTrip} disabled={saveMutation.isPending}>
              {saveMutation.isPending
                ? 'Saving Trip...'
                : isEdit
                  ? 'Save Trip Changes'
                  : 'Register Trip'}
            </Button>
          )}
        </div>
      </div>

      <ConfirmAction
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Cancel trip draft?"
        message="Any unsaved changes, staged payments, and staged Bardana allocations will be discarded without affecting stock, ledgers, or cash."
        confirmLabel="Discard Draft"
        variant="destructive"
        onConfirm={() => {
          setCancelConfirmOpen(false);
          navigate('/trips');
        }}
      />
    </div>
  );
}
