export function validContactPhone(value) {
    if (typeof value !== 'string' || value.length > 40 || !/^[0-9 ()-]*$/.test(value)) return false;
    const digits = value.replace(/[^0-9]/g, '');
    return value === '' || (digits.length > 0 && digits.length <= 11);
}
