import { Input } from '@/components/ui/input';
import { limitPhoneDigits } from '@/lib/phone';

// Controlled sanitization also handles paste, autofill and mobile keyboards.
// No native maxLength: it would truncate formatted paste before normalization.
export function PhoneInput({ value, onValueChange, ...props }) {
  return <Input {...props} type="tel" inputMode="numeric" value={value ?? ''}
    onChange={(e) => onValueChange(limitPhoneDigits(e.target.value))} />;
}
