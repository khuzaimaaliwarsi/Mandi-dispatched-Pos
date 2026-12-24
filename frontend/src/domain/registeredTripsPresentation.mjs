// Display-only helpers for Registered Trips. No financial journal or trip state is changed.
// Trip rows preserve their own cost; the list total must not double-count a cost
// moved from an At Store purchase to a visible child truck Trip.
function monetaryCents(value) {
  const text = String(value ?? '0').trim();
  const parts = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!parts) throw new Error('Invalid Trip monetary amount');
  const amount = BigInt(parts[2]) * 100n + BigInt((parts[3] || '').padEnd(2, '0'));
  return parts[1] ? -amount : amount;
}

function fixedAmount(cents) {
  const sign = cents < 0n ? '-' : '';
  const absolute = cents < 0n ? -cents : cents;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function registeredTripsCostTotal(trips = []) {
  const visibleIds = new Set(trips.map((trip) => trip.id));
  let cents = 0n;
  for (const trip of trips) {
    cents += monetaryCents(trip.totals?.tripCost);
    const transfer = trip.storeDispatch;
    // Deduct the transfer only when the original purchase is ALSO in this list.
    // When users filter to dispatched trucks alone, those trucks retain their cost.
    if (transfer?.sourceTripId && visibleIds.has(transfer.sourceTripId)) {
      cents -= monetaryCents(transfer.allocatedMaterialCost);
      cents -= monetaryCents(transfer.allocatedOverheadCost);
    }
  }
  return fixedAmount(cents);
}

export function registeredTripRoute(trip) {
  const origin = trip?.from || '—';
  const destination = trip?.to || '—';
  const store = trip?.storeDispatch?.storeName?.trim();
  return store ? `${store} (${origin}) → ${destination}` : `${origin} → ${destination}`;
}
