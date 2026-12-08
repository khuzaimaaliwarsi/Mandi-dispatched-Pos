export function openingStockPayload(form) {
  return {
    effectiveDate: form.date,
    itemId: form.itemId || null,
    quantity: Number(form.qty),
    unitCost: form.rate,
    batch: form.batch.trim(),
    expiryDate: form.expiry || null,
    ...(!form.itemId ? { newItem: {
      name: form.name.trim(), capacityKg: form.capacity,
      rotationPolicy: form.policy, retailPrice: form.retailPrice,
      wholesalePrice: form.wholesalePrice,
    } } : {}),
  };
}
