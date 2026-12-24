// Keep mobile numbers as text to preserve leading zeroes.
export function normalizeDriverPhone(value) {
  return String(value ?? '').replace(/[^0-9]/g, '').slice(0, 11);
}

// Driver phone is optional; when supplied, it must have exactly 11 digits.
export function isValidDriverPhone(value) {
  return value === '' || /^[0-9]{11}$/.test(value);
}
