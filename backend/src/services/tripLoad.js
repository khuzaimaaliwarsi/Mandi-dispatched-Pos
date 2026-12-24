import { ValidationError } from '../utils/errors.js';

// Operational cargo information only; never used to recompute purchase or ledger values.
export async function resolveTripLoad(client, input) {
    if (input === undefined) return null;
    const quantity = String(input?.quantity ?? '').trim();
    if (!input?.unitId || !/^\d{1,12}(?:\.\d{1,6})?$/.test(quantity) || Number(quantity) <= 0) {
        throw new ValidationError('Select a measurement unit and a positive quantity (up to 6 decimals)');
    }
    const { rows } = await client.query(
        `SELECT id, name, kg_per_unit FROM public.units
         WHERE id=$1 AND active=TRUE AND unit_kind IN ('KG','BAG') AND kg_per_unit > 0 FOR SHARE`,
        [input.unitId]
    );
    if (!rows.length) throw new ValidationError('Select an active commodity measurement unit');
    const unit = rows[0];
    return { unitId: unit.id, unitName: unit.name, kgPerUnit: String(unit.kg_per_unit), quantity, ...(input.bagCount ? { bagCount: input.bagCount } : {}) };
}
