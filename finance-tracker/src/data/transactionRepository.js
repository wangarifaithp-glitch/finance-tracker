import { sampleTransactions } from './transactionData.js'
import { loadTransactions, saveTransactions } from './transactionStorage.js'
import { loadDemoFinancialAccounts } from './financialAccountData.js'
import { apiRequest, isDemoMode } from './apiClient.js'

function calculateDemoSummary(transactions) {
  return transactions.reduce(
    (summary, transaction) => {
      if (transaction.type === 'income') summary.totalIncome += transaction.amount
      if (transaction.type === 'expense') summary.totalExpenses += transaction.amount
      summary.transactionCount += 1
      return summary
    },
    { totalIncome: 0, totalExpenses: 0, transactionCount: 0 },
  )
}

function matchesSearch(transaction, query) {
  if (!query) return true
  const search = query.toLocaleLowerCase()
  return [
    transaction.title,
    transaction.category,
    transaction.account,
    transaction.paymentMethod,
    transaction.notes,
  ]
    .filter(Boolean)
    .some((value) => value.toLocaleLowerCase().includes(search))
}

function filterDemoTransactions(transactions, { filters, search }) {
  const account = filters.account
    ? loadDemoFinancialAccounts().find((item) => item.id === filters.account)
    : null
  return transactions
    .filter(
      (transaction) =>
        matchesSearch(transaction, search.trim()) &&
        (!filters.type || transaction.type === filters.type) &&
        (!filters.category || transaction.category === filters.category) &&
        (!filters.provider || transaction.provider === filters.provider) &&
        (!filters.currency || (transaction.originalCurrency || 'KES') === filters.currency) &&
        (!filters.source || (transaction.source || 'manual') === filters.source) &&
        (!filters.account ||
          transaction.accountId === filters.account ||
          transaction.transferAccountId === filters.account ||
          (account && !transaction.accountId && transaction.account === account.name) ||
          (account &&
            !transaction.transferAccountId &&
            transaction.transferAccount === account.name) ||
          (!account &&
            (transaction.account === filters.account ||
              transaction.transferAccount === filters.account))) &&
        (!filters.from || transaction.date >= filters.from) &&
        (!filters.to || transaction.date <= filters.to),
    )
    .sort((left, right) => {
      if (filters.sort === 'oldest') return left.date.localeCompare(right.date)
      if (filters.sort === 'amount-high') return right.amount - left.amount
      if (filters.sort === 'amount-low') return left.amount - right.amount
      if (filters.sort === 'title') return left.title.localeCompare(right.title)
      return right.date.localeCompare(left.date)
    })
}

function mapTransaction(row) {
  return {
    id: row.id,
    title: row.title,
    amount: Number(row.amount),
    type: row.type,
    category: row.category,
    date: row.date,
    account: row.account,
    accountId: row.account_id || '',
    transferAccount: row.transfer_account || '',
    transferAccountId: row.transfer_account_id || '',
    paymentMethod: row.payment_method,
    notes: row.notes,
    description: row.description || row.title,
    merchant: row.merchant || '',
    originalAmount: row.original_amount === null ? Number(row.amount) : Number(row.original_amount),
    originalCurrency: row.original_currency || 'KES',
    postedDate: row.posted_date || row.date,
    transactionStatus: row.transaction_status || 'posted',
    provider: row.provider || '',
    providerReference: row.provider_reference || '',
    source: row.source || 'manual',
    convertedAmount: row.converted_amount === null ? Number(row.amount) : Number(row.converted_amount),
    reportingCurrency: row.reporting_currency || 'KES',
    conversionRate: row.conversion_rate === null ? null : Number(row.conversion_rate),
    conversionDate: row.conversion_date || '',
    reconciliationStatus: row.reconciliation_status || 'manual',
    importedAt: row.imported_at || '',
    receipt: row.receipt_name
      ? {
          name: row.receipt_name,
          type: row.receipt_type,
          path: row.id,
        }
      : null,
  }
}

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing transactions.')
}

export async function getTransactionPage({
  userId,
  filters,
  search,
  page,
  pageSize,
  signal,
}) {
  if (isDemoMode) {
    const allTransactions = loadTransactions() ?? sampleTransactions
    const filtered = filterDemoTransactions(allTransactions, { filters, search })
    const offset = (page - 1) * pageSize
    return {
      transactions: filtered.slice(offset, offset + pageSize),
      totalCount: filtered.length,
      countIsApproximate: false,
      hasNext: offset + pageSize < filtered.length,
      summary: calculateDemoSummary(allTransactions),
    }
  }

  requireBackendUser(userId)
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  if (filters.type) query.set('type', filters.type)
  if (filters.category) query.set('category', filters.category)
  if (filters.provider) query.set('provider', filters.provider)
  if (filters.currency) query.set('currency', filters.currency)
  if (filters.source) query.set('source', filters.source)
  if (filters.account) query.set('account', filters.account)
  if (filters.from) query.set('from', filters.from)
  if (filters.to) query.set('to', filters.to)
  if (filters.sort) query.set('sort', filters.sort)
  if (search.trim()) query.set('search', search.trim())

  const { data, pagination, summary } = await apiRequest(
    `/transactions?${query.toString()}`,
    { signal },
  )
  return {
    transactions: (data || []).map(mapTransaction),
    totalCount: pagination.totalCount,
    countIsApproximate: false,
    hasNext: pagination.hasNext,
    summary: {
      totalIncome: Number(summary.total_income || 0),
      totalExpenses: Number(summary.total_expenses || 0),
      transactionCount: Number(summary.transaction_count || 0),
    },
  }
}

export async function getAccountTransactionPage({
  account,
  userId,
  page,
  pageSize,
  signal,
}) {
  if (isDemoMode) {
    const transactions = loadTransactions() ?? sampleTransactions
    const filtered = transactions
      .filter(
        (transaction) =>
          transaction.accountId === account.id ||
          transaction.transferAccountId === account.id ||
          (!transaction.accountId && transaction.account === account.name) ||
          (!transaction.transferAccountId &&
            transaction.transferAccount === account.name),
      )
      .sort((left, right) => right.date.localeCompare(left.date))
    const offset = (page - 1) * pageSize
    return {
      transactions: filtered.slice(offset, offset + pageSize),
      totalCount: filtered.length,
      hasNext: offset + pageSize < filtered.length,
      countIsApproximate: false,
    }
  }

  requireBackendUser(userId)
  const query = new URLSearchParams({
    account: account.id,
    page: String(page),
    pageSize: String(pageSize),
  })
  const { data, pagination } = await apiRequest(
    `/transactions?${query.toString()}`,
    { signal },
  )
  return {
    transactions: (data || []).map(mapTransaction),
    totalCount: pagination.totalCount,
    hasNext: pagination.hasNext,
    countIsApproximate: false,
  }
}

export async function saveTransaction(transaction, userId, previousTransaction) {
  const isEditing = Boolean(previousTransaction)
  if (isDemoMode) {
    const transactions = loadTransactions() ?? sampleTransactions
    const savedTransaction = {
      ...transaction,
      id: previousTransaction?.id || transaction.id || globalThis.crypto.randomUUID(),
    }
    const nextTransactions = isEditing
      ? transactions.map((item) =>
          item.id === previousTransaction.id ? savedTransaction : item,
        )
      : [savedTransaction, ...transactions]
    saveTransactions(nextTransactions)
    return { warning: '' }
  }

  requireBackendUser(userId)
  const receipt = transaction.receipt
  const body = {
    title: transaction.title,
    description: transaction.description || transaction.title,
    merchant: transaction.merchant || '',
    amount: transaction.amount,
    originalAmount: transaction.originalAmount || transaction.amount,
    originalCurrency: transaction.originalCurrency || 'KES',
    convertedAmount: transaction.amount,
    reportingCurrency: transaction.reportingCurrency || 'KES',
    conversionRate: transaction.conversionRate || 1,
    conversionDate: transaction.conversionDate || transaction.date,
    type: transaction.type,
    category: transaction.category,
    date: transaction.date,
    postedDate: transaction.postedDate || transaction.date,
    transactionStatus: transaction.transactionStatus || 'posted',
    provider: transaction.provider || null,
    providerReference: transaction.providerReference || null,
    source: transaction.source || 'manual',
    reconciliationStatus: transaction.reconciliationStatus || 'manual',
    account: transaction.account,
    accountId: transaction.accountId || null,
    transferAccount: transaction.transferAccount || null,
    transferAccountId: transaction.transferAccountId || null,
    paymentMethod: transaction.paymentMethod,
    notes: transaction.notes || '',
    ...(receipt?.dataUrl
      ? {
          receiptName: receipt.name,
          receiptType: receipt.type,
          receiptData: receipt.dataUrl.split(',')[1],
        }
      : previousTransaction?.receipt && !receipt
        ? { receiptName: null, receiptType: null, receiptData: null }
        : {}),
  }
  const result = await apiRequest(
    isEditing ? `/transactions/${transaction.id}` : '/transactions',
    {
      method: isEditing ? 'PATCH' : 'POST',
      body,
    },
  )
  return { transaction: mapTransaction(result.data), warning: '' }
}

export async function deleteTransaction(transaction, userId) {
  if (isDemoMode) {
    const transactions = loadTransactions() ?? sampleTransactions
    saveTransactions(transactions.filter((item) => item.id !== transaction.id))
    return { warning: '' }
  }

  requireBackendUser(userId)
  await apiRequest(`/transactions/${transaction.id}`, { method: 'DELETE' })
  return { warning: '' }
}

export async function getTransactionReceiptUrl(receipt) {
  if (receipt?.dataUrl) return receipt.dataUrl
  if (!receipt?.path) return null
  const { data } = await apiRequest(`/transactions/${receipt.path}/receipt`)
  return `data:${data.type};base64,${data.data}`
}
