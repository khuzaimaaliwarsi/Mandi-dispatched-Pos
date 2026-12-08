import { DailyRegisterReport } from './DailyRegisterReport';

export function DetailedExpensesPage() {
  return (
    <DailyRegisterReport
      mode="expense"
      title="Detailed Expenses"
      description="Expense-side register for trips, inventory, and operating expenses · PKR"
    />
  );
}
