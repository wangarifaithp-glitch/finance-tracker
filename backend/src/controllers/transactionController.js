import {
  createTransaction,
  deleteTransaction,
  getTransactionReceipt,
  listTransactions,
  updateTransaction,
} from '../services/transactionService.js'
import { asyncHandler } from '../utils/asyncHandler.js'

function mapTransactionBody(body) {
  return {
    title: body.title,
    amount: body.amount,
    type: body.type,
    category: body.category,
    date: body.date,
    account: body.account,
    paymentMethod: body.paymentMethod,
    notes: body.notes,
    accountId: body.accountId || null,
    transferAccountId: body.transferAccountId || null,
    transferAccount: body.transferAccount || null,
    description: body.description,
    merchant: body.merchant,
    originalAmount: body.originalAmount,
    originalCurrency: body.originalCurrency,
    convertedAmount: body.convertedAmount,
    reportingCurrency: body.reportingCurrency,
    conversionRate: body.conversionRate,
    conversionDate: body.conversionDate,
    postedDate: body.postedDate,
    transactionStatus: body.transactionStatus,
    provider: body.provider,
    providerReference: body.providerReference,
    source: body.source,
    reconciliationStatus: body.reconciliationStatus,
    receiptName: body.receiptName,
    receiptType: body.receiptType,
    receiptData: body.receiptData,
  }
}

export const transactionController = {
  list: asyncHandler(async (req, res) => {
    const query = req.validated.query
    const result = await listTransactions(req.auth.userId, {
      type: query.type,
      category: query.category,
      provider: query.provider,
      currency: query.currency,
      source: query.source,
      from: query.from,
      to: query.to,
      account: query.account,
      search: query.search,
      sort: query.sort,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.json({ data: result.data, pagination: result.pagination, summary: result.summary })
  }),

  create: asyncHandler(async (req, res) => {
    const data = await createTransaction(req.auth.userId, mapTransactionBody(req.validated.body))
    res.status(201).json({ data })
  }),

  update: asyncHandler(async (req, res) => {
    const body = req.validated.body
    const data = await updateTransaction(
      req.auth.userId,
      req.validated.params.id,
      body,
    )
    res.json({ data })
  }),

  remove: asyncHandler(async (req, res) => {
    const data = await deleteTransaction(req.auth.userId, req.validated.params.id)
    res.json({ data })
  }),

  receipt: asyncHandler(async (req, res) => {
    const data = await getTransactionReceipt(req.auth.userId, req.validated.params.id)
    res.json({ data })
  }),
}
