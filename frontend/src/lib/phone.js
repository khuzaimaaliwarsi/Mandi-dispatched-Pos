// Keep the leading zero; never treat a phone number as a numeric amount.
export function limitPhoneDigits(value) {
  return String(value ?? '').replace(/[^0-9]/g, '').slice(0, 11);
}

// Allow existing local numbers with common separators without rewriting them.
export function validContactPhone(value) {
  if (typeof value !== 'string' || value.length > 40 || !/^[0-9 ()-]*$/.test(value)) return false;
  const digits = value.replace(/[^0-9]/g, '');
  return value === '' || (digits.length > 0 && digits.length <= 11);
}
