const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./load-ts.cjs');
const { championshipNotificationTemplate, notificationDestination } = loadTs(path.resolve(__dirname,'../src/components/activity/notificationDestination.ts'));
const seasonId = '45ea13cb-4cb4-48d5-8a6b-4de0d0da38b4';
const tournamentId = 'a70ed2c5-fc28-45e8-8c00-287344d53920';
const championshipId = 'a5968424-d073-426d-ae43-a6c456668465';

test('season finals inbox uses the Uzbek title, body and destination for stored and normalized rows', async () => {
  const i18n = require('i18next').createInstance();
  await i18n.init({ lng: 'uz', fallbackLng: false, resources: { uz: { translation: {
    championship: require('../src/lib/i18n/locales/championship-uz.json'),
  } } } });
  for (const [event, template, title, body] of [
    ['reminder','reminder','Final taklifining muddati tugamoqda','Taklifni belgilangan muddatgacha qabul qiling yoki rad eting.'],
    ['ready','online.ready','Onlayn finalingiz tayyor','O‘rningiz tasdiqlandi. Boshlanish vaqtidan oldin turnirni oching.'],
    ['results','online.results','Onlayn chempionat natijalari','Rasmiy natijangiz va olgan medallaringiz tayyor.'],
    ['cancelled','online.cancelled','Onlayn final bekor qilindi','Joriy holatni ko‘rish uchun mavsum finalini oching.'],
    ['invitation','online.invitation','Onlayn finalga taklif','Onlayn finalga yo‘llanma oldingiz. Belgilangan muddatgacha taklifni qabul qiling yoki rad eting.'],
    ['invitation','online.promotion','Onlayn finalda siz uchun joy bo‘shadi','Zaxira ro‘yxatidan onlayn finalga taklif qilindingiz. Belgilangan muddatgacha ishtirokingizni tasdiqlang.'],
  ]) {
    const name = 'season_championship_' + event;
    const data = { seasonId, championshipId, titleKey: 'championship.' + template + 'NotificationTitle', bodyKey: 'championship.' + template + 'NotificationBody' };
    if (event === 'reminder' || event === 'invitation') data.type = name;
    if (event === 'ready' || event === 'results') data.tournamentId = tournamentId;
    for (const type of ['system',name]) {
      const notice = { type, data };
      const key = championshipNotificationTemplate(notice);
      assert.equal(i18n.t(key + 'Title'), title);
      assert.equal(i18n.t(key + 'Body'), body);
      assert.deepEqual({ ...notificationDestination(notice) }, event === 'ready'
        ? { kind: 'tournament', id: tournamentId } : { kind: 'season', id: seasonId, tab: 'championship' });
    }
  }
  assert.equal(championshipNotificationTemplate({ type: 'system', data: { championshipId, titleKey: 'unrelated' } }), null);
});
