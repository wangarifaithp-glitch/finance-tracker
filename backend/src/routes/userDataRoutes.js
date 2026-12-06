import { Router } from 'express'
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  differenceInCalendarDays,
  format,
  parseISO,
} from 'date-fns'
import { z } from 'zod'
import { query, withTransaction } from '../config/database.js'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { isIsoDate } from '../utils/date.js'
import { AppError } from '../utils/errors.js'

const router = Router()
const uuid = z.string().uuid()
const isoDate = z.string().refine(isIsoDate, 'Date must use YYYY-MM-DD format.')
const isoMonthStart = z.string().refine(
  (value) => isIsoDate(value) && value.endsWith('-01'),
  'Month must use YYYY-MM-01 format.',
)
const currency = z.string().regex(/^[A-Z]{3}$/)

function parse(schema, value) {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new AppError(
      result.error.issues.map((issue) => issue.message).join(' '),
      400,
      'VALIDATION_ERROR',
    )
  }
  return result.data
}

function getTotals(rows) {
  const totals = { income: 0, expenses: 0, transfers: 0, net: 0, transactionCount: rows.length }
  for (const row of rows) {
    const amount = Number(row.amount)
    if (row.type === 'income') totals.income += amount
    if (row.type === 'expense') totals.expenses += amount
    if (row.type === 'transfer') totals.transfers += amount
  }
  totals.net = totals.income - totals.expenses
  return totals
}

function isCalendarOccurrence(event, date) {
  const start = String(event.event_date).slice(0, 10)
  if (date < start) return false
  if (event.recurrence === 'none') return date === start

  const startDate = parseISO(start)
  const occurrenceDate = parseISO(date)
  if (event.recurrence === 'daily') return true
  if (event.recurrence === 'weekly') {
    return differenceInCalendarDays(occurrenceDate, startDate) % 7 === 0
  }
  if (event.recurrence === 'monthly') {
    const interval =
      (occurrenceDate.getFullYear() - startDate.getFullYear()) * 12 +
      occurrenceDate.getMonth() - startDate.getMonth()
    return interval >= 0 && format(addMonths(startDate, interval), 'yyyy-MM-dd') === date
  }
  const interval = occurrenceDate.getFullYear() - startDate.getFullYear()
  return interval >= 0 && format(addYears(startDate, interval), 'yyyy-MM-dd') === date
}

router.use([
  '/profile',
  '/accounts',
  '/budgets',
  '/categories',
  '/savings-goals',
  '/money-journal',
  '/calendar-events',
  '/notifications',
  '/dashboard',
  '/reports',
  '/connections',
], requireAuth)

router.get('/profile', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT p.id, p.full_name, p.avatar_url, p.currency, p.date_format, p.theme,
            u.email
     FROM profiles AS p JOIN users AS u ON u.id = p.id WHERE p.id = $1`,
    [req.auth.userId],
  )
  res.json({ data: rows[0] || null })
}))

router.put('/profile', asyncHandler(async (req, res) => {
  const input = parse(z.object({
    fullName: z.string().trim().max(120).optional(),
    email: z.string().trim().email().max(254).optional(),
    avatarUrl: z.string().max(2048).nullable().optional(),
    currency: currency.optional(),
    dateFormat: z.enum(['MMM d, yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy']).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
  }).refine((value) => Object.keys(value).length > 0), req.body)

  try {
    const data = await withTransaction(async (client) => {
      const current = await client.query(
        'SELECT full_name, email FROM users WHERE id = $1 FOR UPDATE',
        [req.auth.userId],
      )
      if (!current.rows[0]) throw new AppError('Account not found.', 404)
      const nextName = input.fullName ?? current.rows[0].full_name
      const nextEmail = input.email?.toLowerCase() ?? current.rows[0].email
      await client.query(
        'UPDATE users SET full_name = $1, email = $2, updated_at = now() WHERE id = $3',
        [nextName, nextEmail, req.auth.userId],
      )
      const { rows } = await client.query(
        `INSERT INTO profiles (id, full_name, avatar_url, currency, date_format, theme)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           avatar_url = coalesce($3, profiles.avatar_url),
           currency = coalesce($4, profiles.currency),
           date_format = coalesce($5, profiles.date_format),
           theme = coalesce($6, profiles.theme),
           updated_at = now()
         RETURNING id, full_name, avatar_url, currency, date_format, theme`,
        [
          req.auth.userId,
          nextName,
          input.avatarUrl ?? null,
          input.currency ?? null,
          input.dateFormat ?? null,
          input.theme ?? null,
        ],
      )
      return {
        profile: rows[0],
        user: {
          id: req.auth.userId,
          email: nextEmail,
          user_metadata: { full_name: nextName, avatar_url: rows[0].avatar_url },
        },
      }
    })
    res.json({ data })
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError('An account with this email already exists.', 409, 'EMAIL_IN_USE')
    }
    throw error
  }
}))

router.get('/accounts', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT a.id, a.name, a.account_type, a.currency, a.opening_balance,
       a.opening_balance + coalesce(m.balance_delta, 0) AS balance,
       coalesce(m.transaction_count, 0)::int AS transaction_count
     FROM financial_accounts AS a
     LEFT JOIN LATERAL (
       SELECT sum(movement.amount_delta) AS balance_delta, count(*) AS transaction_count
       FROM (
         SELECT CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END AS amount_delta
         FROM transactions AS t WHERE t.user_id = a.user_id AND t.account_id = a.id
         UNION ALL
         SELECT t.amount AS amount_delta
         FROM transactions AS t
         WHERE t.user_id = a.user_id AND t.transfer_account_id = a.id AND t.type = 'transfer'
       ) AS movement
     ) AS m ON true
     WHERE a.user_id = $1 ORDER BY a.name, a.id`,
    [req.auth.userId],
  )
  res.json({ data: rows })
}))

const accountBody = z.object({
  name: z.string().trim().min(1).max(80),
  accountType: z.enum(['cash', 'mpesa', 'bank', 'savings', 'other']),
  currency: currency.default('KES'),
  openingBalance: z.coerce.number().finite().min(0),
})

router.post('/accounts', asyncHandler(async (req, res) => {
  const account = parse(accountBody, req.body)
  const { rows } = await query(
    `INSERT INTO financial_accounts (user_id, name, account_type, currency, opening_balance)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, account_type, currency, opening_balance`,
    [req.auth.userId, account.name, account.accountType, account.currency, account.openingBalance],
  )
  res.status(201).json({ data: rows[0] })
}))

router.put('/accounts/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const account = parse(accountBody, req.body)
  const data = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE financial_accounts
       SET name = $1, account_type = $2, currency = $3, opening_balance = $4, updated_at = now()
       WHERE id = $5 AND user_id = $6
       RETURNING id, name, account_type, currency, opening_balance`,
      [account.name, account.accountType, account.currency, account.openingBalance, id, req.auth.userId],
    )
    if (!rows[0]) throw new AppError('Account not found.', 404)
    await client.query(
      `UPDATE transactions SET account = $1
       WHERE user_id = $2 AND account_id = $3`,
      [account.name, req.auth.userId, id],
    )
    await client.query(
      `UPDATE transactions SET transfer_account = $1
       WHERE user_id = $2 AND transfer_account_id = $3`,
      [account.name, req.auth.userId, id],
    )
    return rows[0]
  })
  res.json({ data })
}))

router.delete('/accounts/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query(
    'DELETE FROM financial_accounts WHERE id = $1 AND user_id = $2',
    [id, req.auth.userId],
  )
  if (!rowCount) throw new AppError('Account not found.', 404)
  res.json({ data: { deleted: true } })
}))

router.get('/categories', asyncHandler(async (req, res) => {
  const type = parse(z.enum(['income', 'expense']), req.query.type || 'expense')
  const { rows } = await query(
    'SELECT id, name, type, color, icon FROM categories WHERE user_id = $1 AND type = $2 ORDER BY name',
    [req.auth.userId, type],
  )
  res.json({ data: rows })
}))

router.get('/budgets', asyncHandler(async (req, res) => {
  const { month } = parse(z.object({ month: isoMonthStart }), req.query)
  const { rows } = await query(
    `SELECT b.id, b.name, b.amount, b.period_month, b.warning_percentage,
            b.category_id, c.name AS category_name,
            coalesce(spending.spent, 0) AS spent
     FROM budgets AS b
     LEFT JOIN categories AS c ON c.id = b.category_id AND c.user_id = b.user_id
     LEFT JOIN LATERAL (
       SELECT sum(t.amount) AS spent FROM transactions AS t
       WHERE t.user_id = b.user_id AND t.type = 'expense'
         AND t.date >= b.period_month
         AND t.date < (b.period_month + interval '1 month')::date
         AND (c.name IS NULL OR t.category = c.name)
     ) AS spending ON true
     WHERE b.user_id = $1 AND b.period_month = $2
     ORDER BY b.name, b.id`,
    [req.auth.userId, month],
  )
  res.json({ data: rows })
}))

const budgetBody = z.object({
  name: z.string().trim().min(1).max(100),
  amount: z.coerce.number().positive().finite(),
  periodMonth: z.string().regex(/^\d{4}-\d{2}-01$/),
  warningPercentage: z.coerce.number().int().min(1).max(100).default(85),
  categoryId: uuid.nullable().optional(),
})

async function saveBudget(req, res, isUpdate) {
  const budget = parse(budgetBody, req.body)
  const id = isUpdate ? parse(uuid, req.params.id) : null
  if (budget.categoryId) {
    const { rowCount } = await query(
      'SELECT 1 FROM categories WHERE id = $1 AND user_id = $2',
      [budget.categoryId, req.auth.userId],
    )
    if (!rowCount) throw new AppError('The selected category does not belong to this user.', 400)
  }
  const params = [
    budget.name,
    budget.amount,
    budget.periodMonth,
    budget.warningPercentage,
    budget.categoryId || null,
    req.auth.userId,
  ]
  const result = isUpdate
    ? await query(
        `UPDATE budgets SET name = $1, amount = $2, period_month = $3,
          warning_percentage = $4, category_id = $5, updated_at = now()
         WHERE id = $7 AND user_id = $6
         RETURNING id, name, amount, period_month, warning_percentage, category_id`,
        [...params, id],
      )
    : await query(
        `INSERT INTO budgets (name, amount, period_month, warning_percentage, category_id, user_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, amount, period_month, warning_percentage, category_id`,
        params,
      )
  if (!result.rows[0]) throw new AppError('Budget not found.', 404)
  res.status(isUpdate ? 200 : 201).json({ data: result.rows[0] })
}

router.post('/budgets', asyncHandler((req, res) => saveBudget(req, res, false)))
router.put('/budgets/:id', asyncHandler((req, res) => saveBudget(req, res, true)))
router.delete('/budgets/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query('DELETE FROM budgets WHERE id = $1 AND user_id = $2', [id, req.auth.userId])
  if (!rowCount) throw new AppError('Budget not found.', 404)
  res.json({ data: { deleted: true } })
}))

const goalBody = z.object({
  title: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  targetAmount: z.coerce.number().positive().finite(),
  deadline: isoDate.nullable().optional(),
  icon: z.string().trim().min(1).max(40),
  color: z.string().trim().min(1).max(40),
})

router.get('/savings-goals', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT id, title, category, target_amount, saved_amount, deadline, icon, color, created_at, updated_at
     FROM savings_goals WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [req.auth.userId],
  )
  res.json({ data: rows })
}))

async function saveGoal(req, res, isUpdate) {
  const goal = parse(goalBody, req.body)
  const id = isUpdate ? parse(uuid, req.params.id) : null
  const params = [
    goal.title,
    goal.category,
    goal.targetAmount,
    goal.deadline || null,
    goal.icon,
    goal.color,
    req.auth.userId,
  ]
  const result = isUpdate
    ? await query(
        `UPDATE savings_goals
         SET title = $1, category = $2, target_amount = $3, deadline = $4,
             icon = $5, color = $6, updated_at = now()
         WHERE user_id = $7 AND id = $8
         RETURNING id, title, category, target_amount, saved_amount, deadline, icon, color, created_at, updated_at`,
        [...params.slice(0, 6), req.auth.userId, id],
      )
    : await query(
        `INSERT INTO savings_goals (title, category, target_amount, deadline, icon, color, user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, title, category, target_amount, saved_amount, deadline, icon, color, created_at, updated_at`,
        params,
      )
  if (!result.rows[0]) throw new AppError('Savings goal not found.', 404)
  res.status(isUpdate ? 200 : 201).json({ data: result.rows[0] })
}

router.post('/savings-goals', asyncHandler((req, res) => saveGoal(req, res, false)))
router.put('/savings-goals/:id', asyncHandler((req, res) => saveGoal(req, res, true)))
router.delete('/savings-goals/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query('DELETE FROM savings_goals WHERE id = $1 AND user_id = $2', [id, req.auth.userId])
  if (!rowCount) throw new AppError('Savings goal not found.', 404)
  res.json({ data: { deleted: true } })
}))

router.post('/savings-goals/:id/movements', asyncHandler(async (req, res) => {
  const goalId = parse(uuid, req.params.id)
  const movement = parse(z.object({
    movement: z.enum(['contribution', 'withdrawal']),
    amount: z.coerce.number().positive().finite(),
    note: z.string().max(300).default(''),
  }), req.body)
  const completedNow = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT saved_amount, target_amount FROM savings_goals
       WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [goalId, req.auth.userId],
    )
    if (!rows[0]) throw new AppError('Savings goal not found.', 404)
    const saved = Number(rows[0].saved_amount)
    if (movement.movement === 'withdrawal' && movement.amount > saved) {
      throw new AppError('You cannot withdraw more than the amount saved.', 400)
    }
    const nextSaved = saved + (movement.movement === 'contribution' ? movement.amount : -movement.amount)
    await client.query(
      `INSERT INTO savings_goal_contributions (user_id, goal_id, movement, amount, note)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.auth.userId, goalId, movement.movement, movement.amount, movement.note],
    )
    await client.query(
      'UPDATE savings_goals SET saved_amount = $1, updated_at = now() WHERE id = $2',
      [nextSaved, goalId],
    )
    return movement.movement === 'contribution' &&
      saved < Number(rows[0].target_amount) &&
      nextSaved >= Number(rows[0].target_amount)
  })
  res.json({ data: { completedNow } })
}))

router.get('/savings-goals/:id/history', asyncHandler(async (req, res) => {
  const goalId = parse(uuid, req.params.id)
  const page = parse(z.coerce.number().int().min(1).default(1), req.query.page)
  const pageSize = 20
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT id, movement, amount, note, created_at
       FROM savings_goal_contributions
       WHERE user_id = $1 AND goal_id = $2
       ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4`,
      [req.auth.userId, goalId, pageSize + 1, (page - 1) * pageSize],
    ),
    query(
      'SELECT count(*)::int AS count FROM savings_goal_contributions WHERE user_id = $1 AND goal_id = $2',
      [req.auth.userId, goalId],
    ),
  ])
  res.json({
    data: {
      entries: rows.slice(0, pageSize),
      totalCount: count.rows[0].count,
      hasNext: rows.length > pageSize,
    },
  })
}))

router.get('/money-journal', asyncHandler(async (req, res) => {
  const filters = parse(z.object({
    search: z.string().trim().max(200).default(''),
    from: isoDate.optional(),
    to: isoDate.optional(),
    page: z.coerce.number().int().min(1).default(1),
  }).refine((value) => !value.from || !value.to || value.from <= value.to), req.query)
  if (filters.search && filters.search.split(/\s+/).length > 10) {
    throw new AppError('Search terms are too long.', 400)
  }
  const values = [req.auth.userId]
  const where = ['user_id = $1']
  if (filters.from) {
    values.push(filters.from)
    where.push(`entry_date >= $${values.length}`)
  }
  if (filters.to) {
    values.push(filters.to)
    where.push(`entry_date <= $${values.length}`)
  }
  for (const term of filters.search.split(/\s+/).filter(Boolean)) {
    values.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`)
    const index = values.length
    where.push(`(title ILIKE $${index} OR reflection ILIKE $${index} OR financial_win ILIKE $${index} OR lesson ILIKE $${index} OR array_to_string(tags, ' ') ILIKE $${index})`)
  }
  const predicate = where.join(' AND ')
  const pageSize = 10
  const pageValues = [...values, pageSize + 1, (filters.page - 1) * pageSize]
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT id, title, entry_date, reflection, financial_win, lesson, tags, created_at, updated_at
       FROM money_journal_entries WHERE ${predicate}
       ORDER BY entry_date DESC, created_at DESC
       LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
      pageValues,
    ),
    query(`SELECT count(*)::int AS count FROM money_journal_entries WHERE ${predicate}`, values),
  ])
  res.json({
    data: {
      entries: rows.slice(0, pageSize),
      totalCount: count.rows[0].count,
      hasNext: rows.length > pageSize,
    },
  })
}))

const journalBody = z.object({
  title: z.string().trim().min(1).max(100),
  entryDate: isoDate,
  reflection: z.string().max(12000).default(''),
  financialWin: z.string().max(2000).default(''),
  lesson: z.string().max(2000).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
}).refine((entry) => entry.reflection.trim() || entry.financialWin.trim() || entry.lesson.trim())

async function saveJournalEntry(req, res, isUpdate) {
  const entry = parse(journalBody, req.body)
  const params = [
    req.auth.userId,
    entry.title,
    entry.entryDate,
    entry.reflection,
    entry.financialWin,
    entry.lesson,
    entry.tags,
  ]
  const result = isUpdate
    ? await query(
        `UPDATE money_journal_entries
         SET title = $2, entry_date = $3, reflection = $4, financial_win = $5,
             lesson = $6, tags = $7, updated_at = now()
         WHERE user_id = $1 AND id = $8
         RETURNING id, title, entry_date, reflection, financial_win, lesson, tags, created_at, updated_at`,
        [...params, parse(uuid, req.params.id)],
      )
    : await query(
        `INSERT INTO money_journal_entries
         (user_id, title, entry_date, reflection, financial_win, lesson, tags)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, title, entry_date, reflection, financial_win, lesson, tags, created_at, updated_at`,
        params,
      )
  if (!result.rows[0]) throw new AppError('Journal entry not found.', 404)
  res.status(isUpdate ? 200 : 201).json({ data: result.rows[0] })
}

router.post('/money-journal', asyncHandler((req, res) => saveJournalEntry(req, res, false)))
router.put('/money-journal/:id', asyncHandler((req, res) => saveJournalEntry(req, res, true)))
router.delete('/money-journal/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query(
    'DELETE FROM money_journal_entries WHERE id = $1 AND user_id = $2',
    [id, req.auth.userId],
  )
  if (!rowCount) throw new AppError('Journal entry not found.', 404)
  res.json({ data: { deleted: true } })
}))

router.get('/calendar-events', asyncHandler(async (req, res) => {
  const { from, to } = parse(z.object({ from: isoDate, to: isoDate }).refine(
    (range) => range.from <= range.to && (Date.parse(range.to) - Date.parse(range.from)) / 86400000 <= 366,
    'Choose a valid calendar range of one year or less.',
  ), req.query)
  const { rows } = await query(
    `SELECT id, title, event_type, event_date, amount, recurrence, repeat_until,
            remind_before_days, notes, completed_dates, created_at, updated_at
     FROM financial_calendar_events
     WHERE user_id = $1 AND event_date <= $3
       AND (recurrence <> 'none' OR event_date >= $2)
       AND (repeat_until IS NULL OR repeat_until >= $2)
     ORDER BY event_date, id`,
    [req.auth.userId, from, to],
  )
  res.json({ data: rows })
}))

const calendarBody = z.object({
  title: z.string().trim().min(1).max(100),
  eventType: z.enum(['bill', 'rent', 'payday', 'subscription', 'loan_payment', 'savings_contribution', 'recurring_expense', 'reminder']),
  eventDate: isoDate,
  amount: z.coerce.number().finite().min(0).nullable(),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']),
  repeatUntil: isoDate.nullable(),
  remindBeforeDays: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7)]).nullable(),
  notes: z.string().max(2000).default(''),
}).refine((event) => !event.repeatUntil || event.repeatUntil >= event.eventDate)
  .refine((event) => event.recurrence !== 'none' || !event.repeatUntil)

async function saveCalendarEvent(req, res, isUpdate) {
  const event = parse(calendarBody, req.body)
  const params = [
    req.auth.userId,
    event.title,
    event.eventType,
    event.eventDate,
    event.amount,
    event.recurrence,
    event.repeatUntil,
    event.remindBeforeDays,
    event.notes,
  ]
  const result = isUpdate
    ? await query(
        `UPDATE financial_calendar_events
         SET title = $2, event_type = $3, event_date = $4, amount = $5,
             recurrence = $6, repeat_until = $7, remind_before_days = $8,
             notes = $9, updated_at = now()
         WHERE user_id = $1 AND id = $10
         RETURNING id, title, event_type, event_date, amount, recurrence, repeat_until,
                   remind_before_days, notes, completed_dates, created_at, updated_at`,
        [...params, parse(uuid, req.params.id)],
      )
    : await query(
        `INSERT INTO financial_calendar_events
         (user_id, title, event_type, event_date, amount, recurrence, repeat_until, remind_before_days, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, title, event_type, event_date, amount, recurrence, repeat_until,
                   remind_before_days, notes, completed_dates, created_at, updated_at`,
        params,
      )
  if (!result.rows[0]) throw new AppError('Calendar event not found.', 404)
  res.status(isUpdate ? 200 : 201).json({ data: result.rows[0] })
}

router.post('/calendar-events', asyncHandler((req, res) => saveCalendarEvent(req, res, false)))
router.put('/calendar-events/:id', asyncHandler((req, res) => saveCalendarEvent(req, res, true)))
router.patch('/calendar-events/:id/occurrences', asyncHandler(async (req, res) => {
  const eventId = parse(uuid, req.params.id)
  const body = parse(z.object({ date: isoDate, isPaid: z.boolean() }), req.body)
  const result = await withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT event_type, event_date, recurrence, repeat_until, completed_dates
       FROM financial_calendar_events WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [eventId, req.auth.userId],
    )
    const event = rows[0]
    if (!event) throw new AppError('Calendar event not found.', 404)
    if (!['bill', 'rent', 'subscription', 'loan_payment', 'savings_contribution', 'recurring_expense'].includes(event.event_type)) {
      throw new AppError('This event type cannot be marked as paid.', 400)
    }
    if (
      (event.repeat_until && body.date > String(event.repeat_until).slice(0, 10)) ||
      !isCalendarOccurrence(event, body.date)
    ) {
      throw new AppError('The selected date is not a valid event occurrence.', 400)
    }
    return client.query(
      `UPDATE financial_calendar_events
       SET completed_dates = CASE
         WHEN $1 AND NOT ($2 = ANY(completed_dates)) THEN array_append(completed_dates, $2::date)
         WHEN NOT $1 THEN array_remove(completed_dates, $2::date)
         ELSE completed_dates
       END, updated_at = now()
       WHERE id = $3 AND user_id = $4`,
      [body.isPaid, body.date, eventId, req.auth.userId],
    )
  })
  res.json({ data: { updated: result.rowCount === 1 } })
}))
router.delete('/calendar-events/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query(
    'DELETE FROM financial_calendar_events WHERE id = $1 AND user_id = $2',
    [id, req.auth.userId],
  )
  if (!rowCount) throw new AppError('Calendar event not found.', 404)
  res.json({ data: { deleted: true } })
}))

router.get('/notifications', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT id, type, title, message, icon, is_read, created_at
     FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [req.auth.userId],
  )
  res.json({ data: rows })
}))
router.patch('/notifications/read-all', asyncHandler(async (req, res) => {
  await query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false', [req.auth.userId])
  res.json({ data: { updated: true } })
}))
router.patch('/notifications/:id/read', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query(
    'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2',
    [id, req.auth.userId],
  )
  if (!rowCount) throw new AppError('Notification not found.', 404)
  res.json({ data: { updated: true } })
}))
router.delete('/notifications/:id', asyncHandler(async (req, res) => {
  const id = parse(uuid, req.params.id)
  const { rowCount } = await query('DELETE FROM notifications WHERE id = $1 AND user_id = $2', [id, req.auth.userId])
  if (!rowCount) throw new AppError('Notification not found.', 404)
  res.json({ data: { deleted: true } })
}))

router.get('/dashboard', asyncHandler(async (req, res) => {
  const userId = req.auth.userId
  const today = new Date()
  const monthStart = format(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), 'yyyy-MM-dd')
  const monthEnd = format(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1)), 'yyyy-MM-dd')
  const [allSummary, monthRows, recentRows, goals, budgetAnalysis] = await Promise.all([
    query(
      `SELECT coalesce(sum(amount) FILTER (WHERE type = 'income'), 0) AS income,
              coalesce(sum(amount) FILTER (WHERE type = 'expense'), 0) AS expenses
       FROM transactions WHERE user_id = $1`,
      [userId],
    ),
    query(
      `SELECT amount, type, category, date FROM transactions
       WHERE user_id = $1 AND date >= $2 AND date < $3 ORDER BY date`,
      [userId, monthStart, monthEnd],
    ),
    query(
      `SELECT id, title, amount, type, category, date, payment_method
       FROM transactions WHERE user_id = $1
       ORDER BY date DESC, id DESC LIMIT 4`,
      [userId],
    ),
    query(
      `SELECT id, title, target_amount, saved_amount, deadline, icon, color
       FROM savings_goals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 4`,
      [userId],
    ),
    getBudgetAnalysis(userId, `${monthStart.slice(0, 7)}`),
  ])
  const monthTransactions = monthRows.rows
  const income = monthTransactions.filter((row) => row.type === 'income')
    .reduce((sum, row) => sum + Number(row.amount), 0)
  const expenses = monthTransactions.filter((row) => row.type === 'expense')
    .reduce((sum, row) => sum + Number(row.amount), 0)
  const categories = new Map()
  for (const row of monthTransactions) {
    if (row.type === 'expense') categories.set(row.category, (categories.get(row.category) || 0) + Number(row.amount))
  }
  const palette = ['#f27c9d', '#8b5cf6', '#eea934', '#35c79a', '#55a9ed']
  const monthCategories = [...categories.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([name, amount], index) => ({ name, amount, color: palette[index % palette.length] }))
  const goalRows = goals.rows.map((goal) => ({
    name: goal.title,
    target: Number(goal.target_amount),
    saved: Number(goal.saved_amount),
    deadline: goal.deadline
      ? new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' }).format(new Date(`${goal.deadline}T12:00:00`))
      : 'No deadline',
    icon: goal.icon === 'laptop' ? 'laptop' : goal.icon === 'travel' ? 'travel' : 'target',
    color: goal.color,
  }))
  const totalBudget = budgetAnalysis.budgets.reduce((sum, budget) => sum + budget.amount, 0)
  const spentBudget = budgetAnalysis.budgets.reduce((sum, budget) => sum + budget.spent, 0)
  const recentTransactions = recentRows.rows.map((row) => ({
    id: row.id,
    name: row.title,
    category: row.category,
    date: new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })
      .format(new Date(`${row.date}T12:00:00`)),
    paymentMethod: row.payment_method,
    amount: row.type === 'expense' ? -Number(row.amount) : Number(row.amount),
    type: row.type,
    icon: row.type === 'income' ? 'income' : row.category === 'Transport' ? 'transport' : 'food',
  }))
  const totalIncome = Number(allSummary.rows[0].income)
  const totalExpenses = Number(allSummary.rows[0].expenses)
  const totalSaved = goals.rows.reduce((sum, goal) => sum + Number(goal.saved_amount), 0)
  const series = [34, 39, 36, 45, 43, 51, 49, 61]
  res.json({
    data: {
      summaryCards: [
        { label: 'Total Balance', amount: totalIncome - totalExpenses, change: 'This period', comparison: 'income minus expenses', icon: 'balance', color: 'purple', trend: series },
        { label: 'Monthly Income', amount: income, change: 'Current month', comparison: 'tracked income', icon: 'income', color: 'green', trend: series },
        { label: 'Monthly Expenses', amount: expenses, change: 'Current month', comparison: 'tracked expenses', icon: 'expenses', color: 'pink', trend: series },
        { label: 'Total Savings', amount: totalSaved, change: 'Across goals', comparison: 'saved so far', icon: 'savings', color: 'gold', trend: series },
      ],
      spendingByRange: {
        week: { total: expenses, categories: monthCategories },
        month: { total: expenses, categories: monthCategories },
        year: { total: expenses, categories: monthCategories },
      },
      monthlyBudget: { total: totalBudget, spent: spentBudget, warningAt: 85 },
      savingsGoals: goalRows,
      transactions: recentTransactions,
    },
  })
}))

router.get('/reports', asyncHandler(async (req, res) => {
  const { from, to, groupBy } = parse(z.object({
    from: isoDate,
    to: isoDate,
    groupBy: z.enum(['day', 'month']).default('day'),
  }).refine((range) => range.from <= range.to && (Date.parse(range.to) - Date.parse(range.from)) / 86400000 <= 3650), req.query)
  if (groupBy === 'day' && (Date.parse(to) - Date.parse(from)) / 86400000 > 400) {
    throw new AppError('Use monthly grouping for report ranges longer than 400 days.', 400)
  }
  const fromDate = parseISO(from)
  const toDate = parseISO(to)
  const dayCount = Math.round((toDate - fromDate) / 86400000) + 1
  const previousTo = format(addDays(fromDate, -1), 'yyyy-MM-dd')
  const previousFrom = format(addDays(fromDate, -dayCount), 'yyyy-MM-dd')
  const [current, previous, savings, movements] = await Promise.all([
    query('SELECT amount, type, category, date, id, title, account FROM transactions WHERE user_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date, id', [req.auth.userId, from, to]),
    query('SELECT amount, type FROM transactions WHERE user_id = $1 AND date BETWEEN $2 AND $3', [req.auth.userId, previousFrom, previousTo]),
    query(
      `SELECT coalesce(sum(saved_amount), 0) AS total_saved,
              coalesce(sum(target_amount), 0) AS total_target,
              count(*) FILTER (WHERE saved_amount < target_amount)::int AS active_goals,
              count(*) FILTER (WHERE saved_amount >= target_amount)::int AS completed_goals
       FROM savings_goals WHERE user_id = $1`,
      [req.auth.userId],
    ),
    query(
      `SELECT movement, amount FROM savings_goal_contributions
       WHERE user_id = $1 AND created_at::date BETWEEN $2 AND $3`,
      [req.auth.userId, from, to],
    ),
  ])
  const totals = getTotals(current.rows)
  const previousTotals = getTotals(previous.rows)
  const grouped = new Map()
  for (const row of current.rows) {
    const period = groupBy === 'month' ? `${row.date.slice(0, 7)}-01` : row.date
    const bucket = grouped.get(period) || { income: 0, expenses: 0 }
    if (row.type === 'income') bucket.income += Number(row.amount)
    if (row.type === 'expense') bucket.expenses += Number(row.amount)
    grouped.set(period, bucket)
  }
  const series = []
  let runningBalance = 0
  let cursor = groupBy === 'month'
    ? new Date(`${from.slice(0, 7)}-01T00:00:00Z`)
    : fromDate
  const endCursor = groupBy === 'month'
    ? new Date(`${to.slice(0, 7)}-01T00:00:00Z`)
    : toDate
  while (cursor <= endCursor) {
    const period = groupBy === 'month'
      ? `${cursor.toISOString().slice(0, 7)}-01`
      : format(cursor, 'yyyy-MM-dd')
    const bucket = grouped.get(period) || { income: 0, expenses: 0 }
    const net = bucket.income - bucket.expenses
    runningBalance += net
    series.push({ period, ...bucket, net, balance: runningBalance })
    cursor = groupBy === 'month' ? addMonths(cursor, 1) : addDays(cursor, 1)
  }
  const categoryTotals = new Map()
  for (const row of current.rows) {
    if (row.type === 'expense') categoryTotals.set(row.category, (categoryTotals.get(row.category) || 0) + Number(row.amount))
  }
  const categories = [...categoryTotals.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((left, right) => right.amount - left.amount)
  const savingsSummary = savings.rows[0]
  const movementSummary = movements.rows.reduce((result, row) => {
    if (row.movement === 'contribution') result.contributedInPeriod += Number(row.amount)
    else result.withdrawnInPeriod += Number(row.amount)
    return result
  }, { contributedInPeriod: 0, withdrawnInPeriod: 0 })
  res.json({
    data: {
      totals,
      previousTotals,
      series,
      categories,
      largestExpenses: current.rows
        .filter((row) => row.type === 'expense')
        .sort((left, right) => Number(right.amount) - Number(left.amount))
        .slice(0, 10)
        .map((row) => ({ id: row.id, title: row.title, date: row.date, category: row.category, amount: Number(row.amount), account: row.account })),
      savings: {
        totalSaved: Number(savingsSummary.total_saved),
        totalTarget: Number(savingsSummary.total_target),
        activeGoals: savingsSummary.active_goals,
        completedGoals: savingsSummary.completed_goals,
        ...movementSummary,
      },
      budgetsConfigured: false,
    },
  })
}))

router.get('/connections/providers', (_req, res) => {
  res.json({ data: [] })
})
router.get('/connections', (_req, res) => res.json({ data: [] }))
router.get('/connections/sync-events', (_req, res) => res.json({ data: [] }))
router.get('/connections/connected-accounts', (_req, res) => res.json({ data: [] }))
router.delete('/connections/:id', (_req, _res, next) => {
  next(new AppError('Financial provider connections are not available in this deployment.', 501))
})
router.post('/connections/:id/sync', (_req, _res, next) => {
  next(new AppError('Live provider synchronization is not available in this deployment.', 501))
})

export default router
