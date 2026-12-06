import { query } from '../config/database.js'
import { AppError } from '../utils/errors.js'
import { monthRange } from '../utils/date.js'

export async function getSummary(userId, from, to) {
  const values = [userId]
  const filters = ['user_id = $1']
  if (from) {
    values.push(from)
    filters.push(`date >= $${values.length}`)
  }
  if (to) {
    values.push(to)
    filters.push(`date <= $${values.length}`)
  }
  const { rows } = await query(
    `SELECT
       coalesce(sum(amount) FILTER (WHERE type = 'income'), 0) AS income,
       coalesce(sum(amount) FILTER (WHERE type = 'expense'), 0) AS expenses,
       coalesce(sum(amount) FILTER (WHERE type = 'transfer'), 0) AS transfers,
       count(*)::int AS "transactionCount"
     FROM transactions WHERE ${filters.join(' AND ')}`,
    values,
  )
  const summary = rows[0]
  summary.net = Number(summary.income) - Number(summary.expenses)
  return summary
}

export async function getSpending(userId, from, to) {
  const values = [userId]
  const filters = ['user_id = $1', "type = 'expense'"]
  if (from) {
    values.push(from)
    filters.push(`date >= $${values.length}`)
  }
  if (to) {
    values.push(to)
    filters.push(`date <= $${values.length}`)
  }
  const { rows } = await query(
    `SELECT category, coalesce(sum(amount), 0) AS amount
     FROM transactions WHERE ${filters.join(' AND ')}
     GROUP BY category ORDER BY amount DESC, category`,
    values,
  )
  const categories = rows.map((row) => ({ category: row.category, amount: Number(row.amount) }))
  return {
    total: categories.reduce((total, category) => total + category.amount, 0),
    categories,
  }
}

export async function getBudgetAnalysis(userId, month) {
  const range = monthRange(month)
  if (!range) throw new AppError('Month must use YYYY-MM format.', 400)
  const { rows } = await query(
    `SELECT b.id, b.name, b.amount, b.period_month, b.warning_percentage,
            b.category_id, c.name AS category_name,
            coalesce(spending.spent, 0) AS spent
     FROM budgets AS b
     LEFT JOIN categories AS c ON c.id = b.category_id AND c.user_id = b.user_id
     LEFT JOIN LATERAL (
       SELECT sum(t.amount) AS spent
       FROM transactions AS t
       WHERE t.user_id = b.user_id AND t.type = 'expense'
         AND t.date >= b.period_month
         AND t.date < (b.period_month + interval '1 month')::date
         AND (c.name IS NULL OR t.category = c.name)
     ) AS spending ON true
     WHERE b.user_id = $1 AND b.period_month = $2
     ORDER BY b.name, b.id`,
    [userId, range.start],
  )
  const budgets = rows.map((budget) => {
    const amount = Number(budget.amount)
    const spent = Number(budget.spent)
    const percentage = amount > 0 ? Math.round((spent / amount) * 100) : 0
    return {
      id: budget.id,
      name: budget.name,
      amount,
      spent,
      remaining: Math.max(amount - spent, 0),
      percentage,
      exceeded: spent > amount,
      warning: spent <= amount && percentage >= budget.warning_percentage,
      warningPercentage: budget.warning_percentage,
      periodMonth: budget.period_month,
      categoryId: budget.category_id,
    }
  })
  return {
    month,
    budgets,
    totalAmount: budgets.reduce((total, item) => total + item.amount, 0),
    totalSpent: budgets.reduce((total, item) => total + item.spent, 0),
  }
}

export async function getSavingsAnalysis(userId) {
  const { rows } = await query(
    `SELECT id, title, target_amount, saved_amount, deadline, created_at
     FROM savings_goals WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [userId],
  )
  const goals = rows.map((goal) => {
    const target = Number(goal.target_amount)
    const saved = Number(goal.saved_amount)
    const completed = saved >= target
    return {
      id: goal.id,
      title: goal.title,
      target,
      saved,
      remaining: Math.max(target - saved, 0),
      percentage: target > 0 ? Math.min(100, Math.round((saved / target) * 100)) : 0,
      completed,
      deadline: goal.deadline,
    }
  })
  return {
    goals,
    totalTarget: goals.reduce((sum, goal) => sum + goal.target, 0),
    totalSaved: goals.reduce((sum, goal) => sum + goal.saved, 0),
    activeGoals: goals.filter((goal) => !goal.completed).length,
    completedGoals: goals.filter((goal) => goal.completed).length,
  }
}

export async function getInsights(userId) {
  const currentDate = new Date()
  const month = `${currentDate.getUTCFullYear()}-${String(currentDate.getUTCMonth() + 1).padStart(2, '0')}`
  const range = monthRange(month)
  const [summary, spending, budgets, savings] = await Promise.all([
    getSummary(userId, range.start, range.endExclusive),
    getSpending(userId, range.start, range.endExclusive),
    getBudgetAnalysis(userId, month),
    getSavingsAnalysis(userId),
  ])
  const insights = []
  if (spending.categories.length) {
    insights.push({
      type: 'top_category',
      title: 'Top spending category',
      detail: `${spending.categories[0].category} is your largest expense category this month.`,
      amount: spending.categories[0].amount,
    })
  }
  insights.push({
    type: 'cash_flow',
    title: summary.net >= 0 ? 'Positive cash flow' : 'Negative cash flow',
    detail: summary.net >= 0
      ? 'Income is ahead of expenses this month.'
      : 'Expenses are ahead of income this month.',
    amount: Math.abs(summary.net),
  })
  const exceeded = budgets.budgets.filter((budget) => budget.exceeded)
  if (exceeded.length) {
    insights.push({
      type: 'budget',
      title: 'Budgets exceeded',
      detail: `${exceeded.length} budget${exceeded.length === 1 ? '' : 's'} are above their limits.`,
    })
  }
  if (savings.completedGoals) {
    insights.push({
      type: 'savings',
      title: 'Savings milestones',
      detail: `${savings.completedGoals} savings goal${savings.completedGoals === 1 ? '' : 's'} are complete.`,
    })
  }
  return insights
}
