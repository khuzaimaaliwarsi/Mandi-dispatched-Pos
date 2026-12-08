import { DailyRegisterReport } from './DailyRegisterReport';

export function IncomeExpensePage() {
  return (
    <DailyRegisterReport
      mode="combined"
      title="Income & Expense"
      description="Date-wise bills, recognized income/costs, and actual payments · PKR"
    />
  );
}
