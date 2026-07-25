const { prisma } = require('../config/db');
const crypto = require('crypto');
require('dotenv').config();

let razorpay = null;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_ID !== 'your_razorpay_key_id') {
  const Razorpay = require('razorpay');
  razorpay = new Razorpay({
    key_id:     process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

const getPlans = async (req, res) => {
  try {
    const plans = await prisma.creditPlan.findMany({ where: { is_active: true } });
    res.json(plans);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getCreditUsage = async (req, res) => {
  try {
    const [purchasedAgg, spentAgg, user] = await Promise.all([
      prisma.payment.aggregate({
        _sum: { credits_purchased: true },
        where: { user_id: req.user.id, status: 'completed' },
      }),
      prisma.creditTransaction.aggregate({
        _sum: { credits_used: true },
        where: { user_id: req.user.id, type: 'debit' },
      }),
      prisma.user.findUnique({ where: { id: req.user.id }, select: { credits: true } }),
    ]);

    res.json({
      total_purchased: purchasedAgg._sum.credits_purchased || 0,
      total_spent:     spentAgg._sum.credits_used || 0,
      credits_left:    user?.credits || 0,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getCreditHistory = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const offset = (page - 1) * limit;

    const total = await prisma.creditTransaction.count({ where: { user_id: req.user.id } });

    // No FK on credit_transactions.project_id → project, so join manually
    // to preserve the original `project_name` field on each row.
    const rows = await prisma.creditTransaction.findMany({
      where: { user_id: req.user.id },
      orderBy: { created_at: 'desc' },
      take: limit, skip: offset,
    });

    const projectIds = [...new Set(rows.map(r => r.project_id).filter(Boolean))];
    const projects = projectIds.length
      ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
      : [];
    const nameById = Object.fromEntries(projects.map(p => [p.id, p.name]));

    const data = rows.map(r => ({ ...r, project_name: r.project_id ? nameById[r.project_id] || null : null }));

    res.json({
      data,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Deduct credits ─────────────────────────────────────────
// Call this from the frontend (or any service) at the moment a
// credit-consuming action succeeds — scene generation, profiling,
// export, etc. The deduction is atomic and concurrency-safe: the
// balance is guarded with a `gte` check inside the update, so two
// simultaneous requests can never overdraw the account.
//
// Body: { amount: number (>0), action: string, project_id?: number }
// 402 is returned when the user does not have enough credits.
const deductCredits = async (req, res) => {
  try {
    const { amount, action, project_id } = req.body;

    const credits = Number(amount);
    if (!Number.isFinite(credits) || credits <= 0) {
      return res.status(400).json({ message: 'A positive `amount` (credits to deduct) is required.' });
    }
    if (!action || typeof action !== 'string' || !action.trim()) {
      return res.status(400).json({ message: 'An `action` label is required (what the credits are spent on).' });
    }

    const result = await prisma.$transaction(async (tx) => {
      // Guarded decrement — only matches (and updates) the row if the
      // user still has at least `credits` left, so the balance can
      // never go negative under concurrent deductions.
      const updated = await tx.user.updateMany({
        where: { id: req.user.id, credits: { gte: credits } },
        data:  { credits: { decrement: credits } },
      });

      if (updated.count === 0) return { ok: false };

      const txn = await tx.creditTransaction.create({
        data: {
          user_id:      req.user.id,
          action:       action.trim(),
          project_id:   project_id ? Number(project_id) : null,
          credits_used: credits,
          type:         'debit',
          status:       'completed',
        },
      });

      const user = await tx.user.findUnique({
        where: { id: req.user.id },
        select: { credits: true },
      });

      return { ok: true, txn, credits_left: user?.credits ?? 0 };
    });

    if (!result.ok) {
      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { credits: true },
      });
      return res.status(402).json({
        message:          'Insufficient credits',
        credits_left:     user?.credits ?? 0,
        credits_required: credits,
      });
    }

    res.json({
      message:          'Credits deducted',
      transaction_id:   result.txn.id,
      credits_deducted: credits,
      credits_left:     result.credits_left,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const createOrder = async (req, res) => {
  try {
    const { plan_id } = req.body;
    const plan = await prisma.creditPlan.findUnique({ where: { id: Number(plan_id) } });
    if (!plan) return res.status(404).json({ message: 'Plan not found' });

    let orderId;
    if (razorpay) {
      const order = await razorpay.orders.create({
        amount:   Number(plan.price) * 100,
        currency: 'INR',
        receipt:  `receipt_${Date.now()}`,
        notes:    { plan_id: plan.id, user_id: req.user.id },
      });
      orderId = order.id;
    } else {
      orderId = `order_mock_${crypto.randomBytes(8).toString('hex')}`;
      console.log(`[DEV] Mock Razorpay order created: ${orderId} for plan ${plan.name}`);
    }

    await prisma.payment.create({
      data: {
        user_id: req.user.id,
        razorpay_order_id: orderId,
        plan_name: plan.name,
        amount: plan.price,
        credits_purchased: plan.credits,
        status: 'pending',
      },
    });

    res.json({
      order_id:    orderId,
      amount:      Number(plan.price) * 100,
      currency:    'INR',
      key_id:      process.env.RAZORPAY_KEY_ID || 'mock',
      plan,
      is_mock:     !razorpay,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const verifyPayment = async (req, res) => {
  try {
    const { order_id, payment_id, razorpay_signature, payment_method } = req.body;

    const payment = await prisma.payment.findFirst({
      where: { razorpay_order_id: order_id, user_id: req.user.id },
    });
    if (!payment) return res.status(404).json({ message: 'Order not found' });

    // Idempotency — already settled, return success without double-crediting.
    if (payment.status === 'completed') {
      return res.json({ message: 'Payment already verified', credits_added: 0 });
    }

    if (razorpay && razorpay_signature) {
      const body = order_id + '|' + payment_id;
      const expectedSig = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(body)
        .digest('hex');
      if (expectedSig !== razorpay_signature)
        return res.status(400).json({ message: 'Payment verification failed' });
    }

    const finalPaymentId = payment_id || `pay_mock_${Date.now()}`;

    await prisma.$transaction([
      prisma.payment.update({
        where: { id: payment.id },
        data: {
          razorpay_payment_id: finalPaymentId,
          payment_method: payment_method || 'UPI',
          status: 'completed',
        },
      }),
      prisma.user.update({
        where: { id: req.user.id },
        data: { credits: { increment: payment.credits_purchased } },
      }),
      prisma.creditTransaction.create({
        data: {
          user_id: req.user.id,
          action: `Purchased ${payment.plan_name} plan`,
          credits_used: payment.credits_purchased,
          type: 'credit',
          status: 'completed',
        },
      }),
    ]);

    res.json({ message: 'Payment verified', credits_added: payment.credits_purchased });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

const getPaymentHistory = async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const offset = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      prisma.payment.count({ where: { user_id: req.user.id } }),
      prisma.payment.findMany({
        where: { user_id: req.user.id },
        orderBy: { created_at: 'desc' },
        take: limit, skip: offset,
      }),
    ]);

    res.json({
      data: rows,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Razorpay Webhook ───────────────────────────────────────
// Razorpay calls this endpoint directly on payment.captured event,
// so credits land even if the user closes the browser before the
// frontend hits /verify. Register https://yourdomain.com/api/credits/webhook
// in the Razorpay Dashboard and set RAZORPAY_WEBHOOK_SECRET in .env.
const handleWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (webhookSecret) {
      const receivedSig = req.headers['x-razorpay-signature'];
      if (!receivedSig) return res.status(400).json({ message: 'Missing webhook signature' });

      // req.rawBody is set by the raw body middleware in server.js
      const expectedSig = crypto
        .createHmac('sha256', webhookSecret)
        .update(req.rawBody)
        .digest('hex');
      if (expectedSig !== receivedSig) {
        console.warn('[Webhook] Invalid signature — possible spoofed request');
        return res.status(400).json({ message: 'Invalid webhook signature' });
      }
    }

    const event = req.body;
    if (event.event !== 'payment.captured') return res.json({ message: 'Event ignored' });

    const paymentEntity = event.payload?.payment?.entity;
    if (!paymentEntity) return res.status(400).json({ message: 'Invalid webhook payload' });

    const orderId   = paymentEntity.order_id;
    const paymentId = paymentEntity.id;
    const method    = paymentEntity.method || 'UPI';
    if (!orderId)   return res.status(400).json({ message: 'Missing order_id in payload' });

    const payment = await prisma.payment.findFirst({ where: { razorpay_order_id: orderId } });
    if (!payment) {
      console.warn(`[Webhook] No payment record found for order ${orderId}`);
      // 200 stops Razorpay retries on unknown orders.
      return res.json({ message: 'Order not found — ignored' });
    }
    if (payment.status === 'completed') return res.json({ message: 'Already processed' });

    await prisma.$transaction([
      prisma.payment.update({
        where: { id: payment.id },
        data: { razorpay_payment_id: paymentId, payment_method: method, status: 'completed' },
      }),
      prisma.user.update({
        where: { id: payment.user_id },
        data: { credits: { increment: payment.credits_purchased } },
      }),
      prisma.creditTransaction.create({
        data: {
          user_id: payment.user_id,
          action: `Purchased ${payment.plan_name} plan`,
          credits_used: payment.credits_purchased,
          type: 'credit',
          status: 'completed',
        },
      }),
    ]);

    console.log(`[Webhook] Credits added for order ${orderId} — user ${payment.user_id}, credits: ${payment.credits_purchased}`);
    res.json({ message: 'Webhook processed' });
  } catch (err) {
    console.error('[Webhook] Error:', err);
    res.status(500).json({ message: 'Webhook processing failed' });
  }
};

module.exports = { getPlans, getCreditUsage, getCreditHistory, deductCredits, createOrder, verifyPayment, getPaymentHistory, handleWebhook };
