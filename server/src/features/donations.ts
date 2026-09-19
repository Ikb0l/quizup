import { confirmDonationAtomically } from './donation-confirmation';
import { getAdminInfoForFeatures, logAdminActionFeatures, requireAdminForFeatures } from './helpers';

// DONATIONS RPCs
// ============================================================================

export function rpcInitiateDonation(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  try {
    var request = JSON.parse(payload || '{}');

    if (!Number.isSafeInteger(request.amountCents) || request.amountCents < 100 || request.amountCents > 100000000) {
      throw new Error('Donation amount must be an integer from 100 to 100000000 cents');
    }
    if (request.currency && request.currency !== 'USD') throw new Error('Manual donations currently support USD only');
    if ((request.donorName != null && (typeof request.donorName !== 'string' || request.donorName.length > 100))
      || (request.donorMessage != null && (typeof request.donorMessage !== 'string' || request.donorMessage.length > 1000))
      || (request.isAnonymous != null && typeof request.isAnonymous !== 'boolean')) throw new Error('Invalid donor details');

    // Create pending donation record
    var result = nk.sqlQuery(
      `INSERT INTO donations (user_id, amount_cents, currency, donor_name, donor_message, is_anonymous)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        ctx.userId,
        request.amountCents,
        request.currency || 'USD',
        request.donorName || null,
        request.donorMessage || null,
        request.isAnonymous || false,
      ]
    );
    var rows = Array.isArray(result) ? result : [];

    // In production, integrate with payment provider here
    // For now, return donation ID for manual confirmation

    return JSON.stringify({
      donationId: rows.length > 0 ? rows[0].id : null,
      amountCents: request.amountCents,
      currency: request.currency || 'USD',
      method: 'manual',
      paymentStatus: 'pending_manual_confirmation',
      captured: false,
    });
  } catch (error) {
    logger.error('Error initiating donation: ' + error);
    throw error;
  }
}

export function rpcConfirmDonation(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminForFeatures(ctx, nk, logger);
    var adminInfo = getAdminInfoForFeatures(ctx, nk, logger);
    var request = JSON.parse(payload || '{}');

    if (!request.donationId) {
      throw new Error('donationId is required');
    }

    if (typeof request.reference !== 'string' || request.reference.trim().length < 3 || request.reference.length > 500) {
      throw new Error('A payment receipt or bank reference of 3 to 500 characters is required');
    }
    if (['bank_transfer', 'cash', 'other_offline'].indexOf(request.method) < 0) throw new Error('A manual payment method is required');

    // Get donation
    var donResult = nk.sqlQuery(
      `SELECT user_id, amount_cents, payment_status, payment_provider, currency FROM donations WHERE id = $1`,
      [request.donationId]
    );
    var donRows = Array.isArray(donResult) ? donResult : [];

    if (donRows.length === 0) {
      throw new Error('Donation not found');
    }

    if (donRows[0].payment_provider === 'telegram_stars' || donRows[0].currency === 'XTR') {
      throw new Error('Telegram Stars donations require verified payment confirmation');
    }

    if (donRows[0].currency !== 'USD') throw new Error('Manual confirmation currently supports USD only');
    var userId = donRows[0].user_id;
    var amountCents = parseInt(donRows[0].amount_cents);

    // Find applicable tier
    var tierResult = nk.sqlQuery(
      `SELECT id, tier_name FROM donation_tiers
       WHERE min_amount_cents <= $1 AND is_active = true
       ORDER BY min_amount_cents DESC LIMIT 1`,
      [amountCents]
    );
    var tierRows = Array.isArray(tierResult) ? tierResult : [];

    var tierName = null;

    if (tierRows.length > 0) {
      tierName = tierRows[0].tier_name;
    }

    var confirmed = confirmDonationAtomically(nk, request.donationId, userId, null,
      'Your donation of $' + (amountCents / 100).toFixed(2) + ' has been received. Thank you for supporting us!', null,
      { actorId: adminInfo.adminId, reference: request.reference.trim(), method: request.method });
    if (!confirmed) throw new Error('Donation is no longer pending or was already confirmed');

    logAdminActionFeatures(nk, logger, adminInfo.adminId, adminInfo.telegramId,
      'confirm_donation', 'donation', request.donationId, null,
      { userId: userId, amountCents: amountCents, tierName: tierName, rewardsDisabled: true });

    return JSON.stringify({
      success: true,
      donationId: request.donationId,
      tierName: tierName,
      rewardsDisabled: true,
    });
  } catch (error) {
    logger.error('Error confirming donation: ' + error);
    throw error;
  }
}

export function rpcGetDonorLeaderboard(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    var request = JSON.parse(payload || '{}');
    var limitValue = Number(request.limit);
    var limit = Number.isFinite(limitValue) ? Math.floor(limitValue) : 10;
    if (limit < 1) limit = 1;
    if (limit > 50) limit = 50;

    var currency = request.currency || 'USD';
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw new Error('Invalid currency');
    var result = nk.sqlQuery(
      `SELECT d.user_id, (array_agg(NULLIF(d.donor_name,'') ORDER BY d.completed_at DESC) FILTER(WHERE d.donor_name IS NOT NULL))[1] AS donor_name,
        bool_or(d.is_anonymous) AS is_anonymous, SUM(d.amount_cents) AS total_donated,
        COUNT(*) AS donation_count, MAX(s.value->>'firstName') AS first_name
       FROM donations d LEFT JOIN storage s ON s.user_id=d.user_id AND s.collection='player_data' AND s.key='telegram'
       WHERE d.payment_status='completed' AND d.currency=$2
       GROUP BY d.user_id ORDER BY total_donated DESC,d.user_id LIMIT $1`, [limit,currency]);
    var rows = Array.isArray(result) ? result : [];

    var donors = rows.map(function(row: any, index: number) {
      var displayName = 'Anonymous';
      if (!row.is_anonymous) {
        displayName = row.donor_name || row.first_name || 'Supporter';
      }

      return {
        rank: index + 1,
        displayName: displayName,
        totalDonatedCents: parseInt(row.total_donated) || 0,
        donationCount: parseInt(row.donation_count) || 0,
        isAnonymous: row.is_anonymous,
      };
    });

    return JSON.stringify({
      donors: donors,
      currency: currency,
      unit: currency === 'XTR' ? 'stars' : 'minor_currency_unit',
    });
  } catch (error) {
    logger.error('Error getting donor leaderboard: ' + error);
    throw error;
  }
}

export function rpcAdminGetDonationStats(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminForFeatures(ctx, nk, logger);

    // Total donations
    var totalResult = nk.sqlQuery(
      `SELECT COALESCE(SUM(amount_cents), 0) as total, COUNT(*) as count
       FROM donations WHERE payment_status = 'completed' AND currency='USD'`
    );
    var totalRows = Array.isArray(totalResult) ? totalResult : [];
    var totalCents = totalRows.length > 0 ? parseInt(totalRows[0].total) || 0 : 0;
    var totalCount = totalRows.length > 0 ? parseInt(totalRows[0].count) || 0 : 0;

    // This month
    var monthResult = nk.sqlQuery(
      `SELECT COALESCE(SUM(amount_cents), 0) as total, COUNT(*) as count
       FROM donations
       WHERE payment_status = 'completed' AND currency='USD'
       AND completed_at >= DATE_TRUNC('month', CURRENT_DATE)`
    );
    var monthRows = Array.isArray(monthResult) ? monthResult : [];
    var monthCents = monthRows.length > 0 ? parseInt(monthRows[0].total) || 0 : 0;
    var monthCount = monthRows.length > 0 ? parseInt(monthRows[0].count) || 0 : 0;

    // Unique donors
    var uniqueResult = nk.sqlQuery(
      `SELECT COUNT(DISTINCT user_id) as count FROM donations WHERE payment_status = 'completed' AND currency='USD'`
    );
    var uniqueRows = Array.isArray(uniqueResult) ? uniqueResult : [];
    var uniqueDonors = uniqueRows.length > 0 ? parseInt(uniqueRows[0].count) || 0 : 0;

    var currencyResult = nk.sqlQuery(`SELECT currency, SUM(amount_cents) AS total, COUNT(*) AS count
      FROM donations WHERE payment_status='completed' GROUP BY currency ORDER BY currency`);
    var byCurrency = (Array.isArray(currencyResult) ? currencyResult : []).map(function(row: any) {
      return { currency: row.currency, amount: Number(row.total), count: Number(row.count),
        unit: row.currency === 'XTR' ? 'stars' : 'minor_currency_unit' };
    });
    // Legacy cents fields explicitly represent USD.
    // Average donation
    var avgDonation = totalCount > 0 ? Math.round(totalCents / totalCount) : 0;

    return JSON.stringify({
      currency: 'USD',
      byCurrency: byCurrency,
      totalCents: totalCents,
      totalCount: totalCount,
      monthCents: monthCents,
      monthCount: monthCount,
      uniqueDonors: uniqueDonors,
      avgDonationCents: avgDonation,
    });
  } catch (error) {
    logger.error('Error getting donation stats: ' + error);
    throw error;
  }
}

// ============================================================================

export function rpcGetDonationAvailability(): string {
  return JSON.stringify({ stars: false, manual: true, manualCurrency: 'USD' });
}
