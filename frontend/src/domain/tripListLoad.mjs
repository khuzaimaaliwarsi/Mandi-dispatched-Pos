import { formatOperationalQuantity, validPurchaseDecimal } from './purchaseByWeight.mjs';

// Keep the original measurement snapshot in the tooltip. Only shorten familiar labels.
function shortUnitLabel(unitName, quantity) {
    const name = unitName.replace(/\s*\(\s*\d+(?:\.\d+)?\s*KG\s*\)\s*$/i, '').trim();
    const kind = name.replace(/\b\d+(?:\.\d+)?\s*KG\b/gi, '').trim();
    if (/^jali$/i.test(kind)) return 'Jali';
    if (/^bori$/i.test(kind)) return 'Bori';
    if (/^bags?$/i.test(kind)) return Number(quantity) === 1 ? 'Bag' : 'Bags';
    if (/^KG$/i.test(name)) return 'KG';
    return unitName;
}

// Actual dispatch snapshot only. Never substitute registered or purchased quantity.
export function getTripListLoad(trip) {
    if (!['Dispatched', 'Arrived', 'Closed'].includes(trip?.status)) return null;
    if (trip.storeDispatch) {
        const bags = trip.storeDispatch.actualLoadedBags;
        return { exactQuantity: String(bags), unitName: 'Bags (actual)', text: `${bags} Bags (actual)` };
    }
    const load = trip.dispatch_load;
    if (!load || !validPurchaseDecimal(load.quantity) || typeof load.unitName !== 'string' || !load.unitName.trim()) return null;
    const unitName = load.unitName.trim();
    const exactQuantity = String(load.quantity);
    return {
        exactQuantity,
        unitName,
        text: `${formatOperationalQuantity(exactQuantity)} ${shortUnitLabel(unitName, exactQuantity)}`,
    };
}
