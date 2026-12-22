export type TestCase = {
  id: string
  title: string
  preconditions?: string[]
  steps: [action: string, expectedResult: string][]
  status?: 'Passed' | 'Failed'
}

export const sampleTests: TestCase[] = [
  {
    id: 'TC-001',
    title: 'Create a loan with valid parameters',
    preconditions: ['The user is signed in and the Loans section is open.', 'An account can receive the loan funds.'],
    steps: [
      ['Open the loan application form.', 'The form displays the required fields.'],
      ['Enter a valid amount and term and select a receiving account.', 'The form accepts the values and enables confirmation.'],
      ['Confirm the application.', 'The loan appears in the list with the specified parameters.'],
    ],
  },
  {
    id: 'TC-002',
    title: 'Check the minimum loan amount',
    preconditions: ['The minimum amount is known and a valid loan application is open.'],
    steps: [
      ['Enter an amount one currency unit below the minimum.', 'The form rejects the amount.'],
      ['Enter the minimum amount.', 'The form accepts the amount and enables confirmation.'],
    ],
  },
  {
    id: 'TC-003',
    title: 'Check the maximum loan amount',
    preconditions: ['The maximum amount is known and a valid loan application is open.'],
    steps: [
      ['Enter the maximum amount.', 'The form accepts the amount.'],
      ['Increase the amount by one currency unit.', 'The form displays a limit error and disables confirmation.'],
    ],
  },
  {
    id: 'TC-004',
    title: 'Apply for a loan with an invalid term',
    steps: [
      ['Open the loan application form.', 'The form displays a field for the term.'],
      ['Enter an invalid term and complete the other fields with valid values.', 'The form rejects the term and disables confirmation.'],
    ],
  },
  {
    id: 'TC-005',
    title: 'Repay part of a loan with sufficient funds',
    preconditions: ['An active loan and an account with enough funds are available.'],
    steps: [
      ['Record the loan balance and the account balance.', 'Both balances are visible.'],
      ['Submit an allowed partial repayment.', 'The account is debited and the remaining loan balance is recalculated.'],
    ],
  },
  {
    id: 'TC-006',
    title: 'Attempt a loan repayment with insufficient funds',
    preconditions: ['The repayment amount exceeds the available balance on the payment account.'],
    steps: [
      ['Enter the repayment amount.', 'The repayment form displays the amount and the payment account.'],
      ['Confirm the repayment.', 'The operation is rejected and both balances remain unchanged.'],
    ],
  },
  {
    id: 'TC-007',
    title: 'Check the outstanding loan balance after a partial repayment and page reload',
    preconditions: ['An active loan allows partial repayment.'],
    steps: [
      ['Open the loan details.', 'The current outstanding balance is displayed.'],
      ['Complete an allowed partial repayment.', 'The outstanding balance reflects the repayment.'],
      ['Reload the page.', 'The updated outstanding balance is still displayed.'],
    ],
  },
  {
    id: 'TC-008',
    title: 'Confirm the same loan repayment twice',
    preconditions: ['An active loan and an account with enough funds are available.'],
    steps: [
      ['Prepare an allowed repayment.', 'The confirmation control is available.'],
      ['Activate confirmation twice in quick succession.', 'The account shows a single debit for the repayment.'],
    ],
  },
  {
    id: 'TC-009',
    title: 'Repay a loan in full',
    preconditions: ['An active loan and sufficient funds for full repayment are available.'],
    steps: [
      ['Confirm the full repayment.', 'The outstanding balance reaches zero.'],
      ['Open the list of loans.', 'The loan is marked as fully repaid.'],
    ],
  },
  {
    id: 'TC-010',
    title: 'Compare the repayment history with the loan details',
    preconditions: ['A loan repayment has been completed.'],
    steps: [
      ['Open the transaction history.', 'The repayment appears once in the history.'],
      ['Compare its amount and transaction ID with the loan details.', 'The amount and ID match in both views.'],
    ],
  },
]
