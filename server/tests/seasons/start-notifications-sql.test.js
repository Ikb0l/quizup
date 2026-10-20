const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSeasonFixture } = require('./fixture.cjs');
const { setup } = require('./scenario.cjs');
const migration = fs.readFileSync(path.join(__dirname, '../../migrations/172_season_start_bot_delivery.sql'), 'utf8');

async function fixture(t, migrate = true) {
  const fx = await createSeasonFixture();
  t.after(() => fx.close());
  await fx.pool.query(`CREATE TABLE notification_campaigns (
    id uuid PRIMARY KEY, campaign_type text NOT NULL CONSTRAINT notification_campaigns_campaign_type_check
      CHECK(campaign_type IN('category_new','online_threshold','tournament_new')),
    dedupe_key text NOT NULL, title text NOT NULL, body text NOT NULL, payload_json jsonb NOT NULL,
    action_url text, enumeration_done boolean NOT NULL DEFAULT false, status text NOT NULL DEFAULT 'pending',
    completed_at timestamptz, updated_at timestamptz DEFAULT now(), UNIQUE(campaign_type,dedupe_key));
  CREATE TABLE notification_campaign_deliveries (
    campaign_id uuid REFERENCES notification_campaigns(id), user_id uuid, inbox_status text DEFAULT 'pending',
    telegram_status text DEFAULT 'pending', PRIMARY KEY(campaign_id,user_id));`);
  if (migrate) await fx.pool.query(migration);
  return fx.pool;
}

test('season start inbox and bot audience commit atomically and retries preserve receipts',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
    const p = await fixture(t);
    const f = await setup(p, { notifications: { start: true, results: true, rewards: true } });
    assert.equal((await p.query('SELECT count(*)::int n FROM notification_campaigns')).rows[0].n, 0);
    await p.query('UPDATE season_control SET delivery_enabled=true');
    await Promise.all([p.query('SELECT season_deliver_outbox(2)'), p.query('SELECT season_deliver_outbox(2)')]);
    await p.query('SELECT season_deliver_outbox(20)');
    const campaigns = (await p.query('SELECT * FROM notification_campaigns')).rows;
    assert.equal(campaigns.length, 1);
    assert.equal(campaigns[0].campaign_type, 'season_start');
    assert.equal(campaigns[0].enumeration_done, true, 'the worker must not broadcast to unrelated accounts');
    assert.equal(campaigns[0].payload_json.seasonId, f.sid);
    assert.equal(campaigns[0].action_url, '/season/' + f.sid);
    const counts = async () => (await p.query(`SELECT
      (SELECT count(*)::int FROM notifications) inbox,
      (SELECT count(*)::int FROM notification_campaign_deliveries WHERE inbox_status='sent' AND telegram_status='pending') queued,
      (SELECT count(*)::int FROM season_delivery_outbox WHERE push_status='pending' AND push_campaign_id IS NOT NULL) outbox`)).rows[0];
    assert.deepEqual(await counts(), { inbox: 5, queued: 5, outbox: 5 });
    await p.query('SELECT season_activate($1)', [f.sid]);
    await p.query('SELECT season_deliver_outbox(20)');
    assert.deepEqual(await counts(), { inbox: 5, queued: 5, outbox: 5 });
    for (const status of ['uncertain', 'pending', 'sent', 'skipped']) {
      await p.query('UPDATE notification_campaign_deliveries SET telegram_status=$1 WHERE user_id=$2', [status, f.users[0]]);
      assert.equal((await p.query('SELECT push_status FROM season_delivery_outbox WHERE user_id=$1', [f.users[0]])).rows[0].push_status, status);
    }
  });

test('a failed bot queue transaction leaves the inbox retryable without duplicates',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
    const p = await fixture(t);
    await setup(p, { notifications: { start: true, results: false, rewards: false } });
    await p.query('UPDATE season_control SET delivery_enabled=true');
    await p.query("ALTER TABLE notification_campaigns ADD CONSTRAINT injected_outage CHECK (campaign_type<>'season_start')");
    await p.query('SELECT season_deliver_outbox(20)');
    assert.equal((await p.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 0);
    assert.equal((await p.query('SELECT count(*)::int n FROM season_delivery_outbox WHERE delivered_at IS NULL AND attempts=1')).rows[0].n, 5);
    await p.query('ALTER TABLE notification_campaigns DROP CONSTRAINT injected_outage');
    await p.query('UPDATE season_delivery_outbox SET retry_at=now()');
    await p.query('SELECT season_deliver_outbox(20)');
    assert.equal((await p.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 5);
    assert.equal((await p.query('SELECT count(*)::int n FROM notification_campaign_deliveries')).rows[0].n, 5);
  });

test('later inbox batches reopen a completed campaign and notice opt-outs queue nothing',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
    const p = await fixture(t);
    const f = await setup(p, { notifications: { start: true, results: false, rewards: false } });
    await p.query('UPDATE season_control SET delivery_enabled=true');
    await p.query('SELECT season_deliver_outbox(1)');
    await p.query("UPDATE notification_campaign_deliveries SET telegram_status='sent'");
    await p.query("UPDATE notification_campaigns SET status='completed',completed_at=now()");
    await p.query('SELECT season_deliver_outbox(20)');
    assert.equal((await p.query('SELECT status FROM notification_campaigns')).rows[0].status, 'pending');
    assert.equal((await p.query("SELECT count(*)::int n FROM notification_campaign_deliveries WHERE telegram_status='sent'")).rows[0].n, 1);
    assert.equal((await p.query("SELECT count(*)::int n FROM notification_campaign_deliveries WHERE telegram_status='pending'")).rows[0].n, 4);
    await p.query("UPDATE seasons SET lifecycle='cancelled' WHERE id=$1", [f.sid]);
    await setup(p, { notifications: { start: false, results: false, rewards: false } });
    await p.query('SELECT season_deliver_outbox(20)');
    assert.equal((await p.query('SELECT count(*)::int n FROM notification_campaigns')).rows[0].n, 1);
  });

test('migration does not resend historical start messages or change other season notices',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async t => {
    const p = await fixture(t, false);
    const f = await setup(p, { notifications: { start: true, results: true, rewards: true } });
    await p.query('UPDATE season_control SET delivery_enabled=true');
    await p.query('SELECT season_deliver_outbox(20)');
    await p.query(migration);
    await p.query(`INSERT INTO season_delivery_outbox(season_id,user_id,event_key,document)
      VALUES($1,$2,'test-reward','{"type":"season_reward"}')`, [f.sid, f.users[0]]);
    await p.query('SELECT season_deliver_outbox(20)');
    assert.equal((await p.query('SELECT count(*)::int n FROM notification_campaigns')).rows[0].n, 0);
    assert.equal((await p.query('SELECT count(*)::int n FROM notifications')).rows[0].n, 6);
  });
