import { query } from '../config/database.js'
import { AppError } from '../utils/errors.js'

const transactionColumns = `
  id, title, description, merchant, amount, original_amount, original_currency,
  converted_amount, reporting_currency, conversion_rate, conversion_date,
  type, category, date, posted_date, transaction_status, provider,
  provider_reference, source, reconciliation_status, account, account_id,
  transfer_account, transfer_account_id, payment_method, notes, receipt_name,
  receipt_type, imported_at, created_at, updated_at
`
const sortColumns = {
  date: 'date',
  title: 'title',
  amount: 'amount',
}

async function validateAccounts(userId, transaction) {
  const accountIds = [...new Set(
    [transaction.accountId, transaction.transferAccountId].filter(Boolean),
  )]
  if (!accountIds.length) return transaction
  if (transaction.accountId && transaction.accountId === transaction.transferAccountId) {
    throw new AppError('A transfer destination must differ from its source account.', 400)
  }
  const { rows } = await query(
    'SELECT id, name FROM financial_accounts WHERE user_id = $1 AND id = ANY($2::uuid[])',
    [userId, accountIds],
  )
  if (rows.length !== accountIds.length) {
    throw new AppError('The selected account does not belong to this user.', 400)
  }
  const names = new Map(rows.map((row) => [row.id, row.name]))
  return {
    ...transaction,
    ...(transaction.accountId ? { account: names.get(transaction.accountId) } : {}),
    ...(transaction.transferAccountId
      ? { transferAccount: names.get(transaction.transferAccountId) }
      : {}),
  }
}

function buildFilters(userId, filters) {
  const clauses = ['user_id = $1']
  const values = [userId]
  const add = (clause, value) => {
    values.push(value)
    clauses.push(clause.replace('?', `$${values.length}`))
  }

  if (filters.type) add('type = ?', filters.type)
  if (filters.category) add('category = ?', filters.category)
  if (filters.provider) add('provider = ?', filters.provider)
  if (filters.currency) add('original_currency = ?', filters.currency)
  if (filters.source) add('source = ?', filters.source)
  if (filters.from) add('date >= ?', filters.from)
  if (filters.to) add('date <= ?', filters.to)
  if (filters.account) {
    values.push(filters.account)
    clauses.push(`(account_id = $${values.length} OR transfer_account_id = $${values.length})`)
  }
  if (filters.search) {
    values.push(`%${filters.search.replace(/[\\%_]/g, '\\$&')}%`)
    const position = values.length
    clauses.push(
      `(title ILIKE $${position} ESCAPE '\\' OR category ILIKE $${position} ESCAPE '\\' OR account ILIKE $${position} ESCAPE '\\' OR payment_method ILIKE $${position} ESCAPE '\\' OR notes ILIKE $${position} ESCAPE '\\')`,
    )
  }
  return { where: clauses.join(' AND '), values }
}

export async function listTransactions(userId, filters) {
  const { where, values } = buildFilters(userId, filters)
  const sortBy = sortColumns[filters.sort] || 'date'
  const direction = filters.sort === 'oldest' || filters.sort === 'amount-low' ? 'ASC' : 'DESC'
  const orderBy =
    filters.sort === 'title'
      ? 'title ASC, id ASC'
      : `${sortBy} ${direction}, id ${direction}`
  const offset = (filters.page - 1) * filters.pageSize
  const pagedValues = [...values, filters.pageSize + 1, offset]
  const [records, count, summary] = await Promise.all([
    query(
      `SELECT ${transactionColumns} FROM transactions
       WHERE ${where} ORDER BY ${orderBy} LIMIT $${pagedValues.length - 1}
       OFFSET $${pagedValues.length}`,
      pagedValues,
    ),
    query(`SELECT count(*)::int AS count FROM transactions WHERE ${where}`, values),
    query(
      `SELECT
         coalesce(sum(amount) FILTER (WHERE type = 'income'), 0) AS total_income,
         coalesce(sum(amount) FILTER (WHERE type = 'expense'), 0) AS total_expenses,
         count(*)::int AS transaction_count
       FROM transactions WHERE user_id = $1`,
      [userId],
    ),
  ])
  const hasNext = records.rows.length > filters.pageSize
  return {
    data: records.rows.slice(0, filters.pageSize),
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      totalCount: count.rows[0].count,
      hasNext,
    },
    summary: summary.rows[0],
  }
}

export async function createTransaction(userId, transaction) {
  transaction = await validateAccounts(userId, transaction)
  const values = [
    userId,
    transaction.title,
    transaction.description || transaction.title,
    transaction.merchant || '',
    transaction.amount,
    transaction.originalAmount ?? transaction.amount,
    transaction.originalCurrency || 'KES',
    transaction.convertedAmount ?? transaction.amount,
    transaction.reportingCurrency || 'KES',
    transaction.conversionRate ?? 1,
    transaction.conversionDate || transaction.date,
    transaction.type,
    transaction.category,
    transaction.date,
    transaction.postedDate || transaction.date,
    transaction.transactionStatus || 'posted',
    transaction.provider || null,
    transaction.providerReference || null,
    transaction.source || 'manual',
    transaction.reconciliationStatus || 'manual',
    transaction.account,
    transaction.accountId || null,
    transaction.transferAccount || null,
    transaction.transferAccountId || null,
    transaction.paymentMethod,
    transaction.notes || '',
    transaction.receiptName || null,
    transaction.receiptType || null,
    transaction.receiptData ? Buffer.from(transaction.receiptData, 'base64') : null,
  ]
  const { rows } = await query(
    `INSERT INTO transactions (
       user_id, title, description, merchant, amount, original_amount,
       original_currency, converted_amount, reporting_currency, conversion_rate,
       conversion_date, type, category, date, posted_date, transaction_status,
       provider, provider_reference, source, reconciliation_status, account,
       account_id, transfer_account, transfer_account_id, payment_method, notes,
       receipt_name, receipt_type, receipt_data
     ) VALUES (${values.map((_, index) => `$${index + 1}`).join(', ')})
     RETURNING ${transactionColumns}`,
    values,
  )
  return rows[0]
}

export async function updateTransaction(userId, transactionId, updates) {
  const columnMap = {
    title: 'title',
    description: 'description',
    merchant: 'merchant',
    amount: 'amount',
    originalAmount: 'original_amount',
    originalCurrency: 'original_currency',
    convertedAmount: 'converted_amount',
    reportingCurrency: 'reporting_currency',
    conversionRate: 'conversion_rate',
    conversionDate: 'conversion_date',
    type: 'type',
    category: 'category',
    date: 'date',
    postedDate: 'posted_date',
    transactionStatus: 'transaction_status',
    provider: 'provider',
    providerReference: 'provider_reference',
    source: 'source',
    reconciliationStatus: 'reconciliation_status',
    account: 'account',
    accountId: 'account_id',
    transferAccount: 'transfer_account',
    transferAccountId: 'transfer_account_id',
    paymentMethod: 'payment_method',
    notes: 'notes',
    receiptName: 'receipt_name',
    receiptType: 'receipt_type',
    receiptData: 'receipt_data',
  }
  updates = await validateAccounts(userId, updates)
  const entries = Object.entries(updates).filter(([key]) => columnMap[key])
  if (!entries.length) throw new AppError('Provide at least one field to update.', 400)
  const values = entries.map(([key, value]) =>
    key === 'receiptData' && value ? Buffer.from(value, 'base64') : value,
  )
  const assignments = entries.map(
    ([key], index) => `${columnMap[key]} = $${index + 1}`,
  )
  values.push(transactionId, userId)
  const { rows } = await query(
    `UPDATE transactions SET ${assignments.join(', ')}, updated_at = now()
     WHERE id = $${values.length - 1} AND user_id = $${values.length}
     RETURNING ${transactionColumns}`,
    values,
  )
  if (!rows[0]) throw new AppError('Transaction not found.', 404)
  return rows[0]
}

export async function deleteTransaction(userId, transactionId) {
  const { rows } = await query(
    'DELETE FROM transactions WHERE id = $1 AND user_id = $2 RETURNING id',
    [transactionId, userId],
  )
  if (!rows[0]) throw new AppError('Transaction not found.', 404)
  return { id: rows[0].id }
}

export async function getTransactionReceipt(userId, transactionId) {
  const { rows } = await query(
    'SELECT receipt_type, receipt_data FROM transactions WHERE id = $1 AND user_id = $2',
    [transactionId, userId],
  )
  if (!rows[0]) throw new AppError('Transaction not found.', 404)
  if (!rows[0].receipt_data) throw new AppError('No receipt is attached to this transaction.', 404)
  return {
    type: rows[0].receipt_type,
    data: rows[0].receipt_data.toString('base64'),
  }
}
