// Native Telegram keyboard definitions. The same markup is used by the preview.
export const identity = { name: 'Beneficial Knowledge', username: 'english_quizzy_bot' };
export const destination = {
  play: 'o_live',
  practice: 'bot_practice',
  topics: 'bot_topics',
  tournaments: 'bot_tournaments',
  challenges: 'bot_challenges',
  rankings: 'bot_rankings',
  settings: 'bot_settings',
  friends: 'bot_people',
  season: 'bot_season',
};
export const categories = {
  tournamentNotification: ['Turnirlar', 'Tournaments'],
  challengeNotification: ['Bellashuvlar', 'Challenges'],
  friendRequestNotification: ['Do‘stlik so‘rovlari', 'Friend requests'],
  categoryNotification: ['Yangi mavzular', 'New topics'],
  onlineThresholdNotification: ['Onlayn raqiblar', 'Players online'],
  matchFoundNotification: ['Raqib topildi', 'Match found'],
};
export const defaults = {
  lang: 'uz',
  pushNotifications: true,
  snoozedUntil: 0,
  quietHoursEnabled: false,
  quietHoursStart: 17,
  quietHoursEnd: 2,
  ...Object.fromEntries(Object.keys(categories).map((k) => [k, true])),
};
export const t = (lang, uz, en) => (lang === 'uz' ? uz : en);
export const clock = (h) => String((h + 24) % 24).padStart(2, '0') + ':00';
export function timeNow(now = Date.now()) {
  const d = new Date(now + 5 * 3600 * 1000);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}
export const hours = (prefs) => clock(prefs.quietHoursStart + 5) + ' – ' + clock(prefs.quietHoursEnd + 5);
export function quiet(prefs, now = Date.now()) {
  const h = new Date(now).getUTCHours(),
    a = prefs.quietHoursStart,
    b = prefs.quietHoursEnd;
  return prefs.quietHoursEnabled && (a < b ? h >= a && h < b : a > b && (h >= a || h < b));
}
export function config(lang) {
  const s = (uz, en) => t(lang, uz, en);
  return {
    name: identity.name,
    short_description: s(
      'Mavzu tanlang, do‘stingiz bilan bellashing va turnirlarda qatnashing.',
      'Pick a topic, challenge a friend and compete in live quiz tournaments.',
    ),
    description: s(
      'Savollarga kim tezroq javob beradi?\n\nJonli o‘yinda raqib bilan bellashing, do‘stingizni taklif qiling yoki mustaqil mashq qiling.',
      'Who can answer faster?\n\nFace a live opponent, challenge a friend or practice at your own pace.',
    ),
    commands: [
      ['start', 'Bosh menyu', 'Main menu'],
      ['play', 'Mavzu tanlash va o‘ynash', 'Choose a topic and play'],
      ['tournaments', 'Turnirlarni ko‘rish', 'Browse tournaments'],
      ['rankings', 'Reytingni ko‘rish', 'View rankings'],
      ['challenges', 'Do‘stlar bilan bellashuvlar', 'Challenges with friends'],
      ['notifications', 'Bildirishnomalarni boshqarish', 'Manage notifications'],
      ['settings', 'Til va sozlamalar', 'Language and settings'],
      ['help', 'Qanday o‘ynash kerak?', 'How to play'],
    ].map(([command, u, e]) => ({ command, description: s(u, e) })),
    menu_button: {
      type: 'web_app',
      text: s('O‘ynash', 'Play'),
      web_app: { url: 'https://app.quizupuz.chat/?startapp=o_live' },
    },
  };
}
const btn = (text, action, style) => ({ text, callback_data: 'bk:' + action, ...(style ? { style } : {}) });
const launch = (text, key, style) => ({
  text,
  web_app: { url: 'https://app.quizupuz.chat/?startapp=' + destination[key] },
  ...(style ? { style } : {}),
});
export function message(view, prefs, now = Date.now(), firstName = '') {
  const s = (uz, en) => t(prefs.lang, uz, en);
  const back = (path = 'start') =>
    btn('‹  ' + (path === 'start' ? s('Bosh menyu', 'Main menu') : s('Orqaga', 'Back')), path);
  const play = launch('⚡️ ' + s('O‘ynash', 'Play'), 'play', 'success');
  const make = (title, body, rows, photo = false) => ({
    title,
    body,
    ...(photo ? { photo: 'welcome.jpg' } : {}),
    reply_markup: { inline_keyboard: rows },
  });
  const settings = btn('⚙️ ' + s('Sozlamalar', 'Settings'), 'settings');
  const alerts = btn('🔔 ' + s('Bildirishnomalar', 'Notifications'), 'notifications', 'primary');
  const name = Array.from(firstName.replace(/[\u0000-\u001f\u007f]/g, ' ').trim())
    .slice(0, 40)
    .join('');
  const greeting = name ? s('Salom, ', 'Hi, ') + name + '!' : s('Salom!', 'Welcome!');
  const main = () =>
    make(
      greeting,
      s(
        'Mavzu tanlang va bellashing. Tez va to‘g‘ri javoblar ko‘proq ball beradi.',
        'Pick a topic and play head-to-head. Fast, correct answers earn more points.',
      ),
      [
        [play],
        [
          launch('🏆 ' + s('Turnirlar', 'Tournaments'), 'tournaments', 'primary'),
          launch('📊 ' + s('Reyting', 'Rankings'), 'rankings', 'primary'),
        ],
        [launch('🤝 ' + s('Bellashuvlar', 'Challenges'), 'challenges'), settings],
      ],
      true,
    );
  const toggle = (label, key) =>
    btn(
      (prefs[key] ? '✓  ' : '○  ') + label,
      'set:' + key + ':' + (prefs[key] ? 0 : 1),
      prefs[key] ? 'success' : undefined,
    );
  const paused = prefs.snoozedUntil > now;
  if (prefs.linked === false && (view === 'notifications' || view === 'quiet')) {
    return make(
      s('Bildirishnomalar', 'Notifications'),
      s(
        'Avval ilovani bir marta oching. So‘ng bu yerga qaytib, «Yangilash»ni bosing.',
        'Open the app once to link your player account. Then come back and tap Refresh.',
      ),
      [
        [launch(s('Ilovani ochish', 'Open app'), 'play', 'primary')],
        [btn(s('Yangilash', 'Refresh'), 'notifications'), back()],
      ],
    );
  }
  switch (view) {
    case 'start':
      return main();
    case 'play':
      return make(
        s('Qanday o‘ynaymiz?', 'How would you like to play?'),
        s(
          'Raqib bilan bellashing yoki o‘zingizga qulay tezlikda mashq qiling.',
          'Challenge another player or practice at your own pace.',
        ),
        [
          [launch(s('Reytingli o‘yin', 'Play ranked'), 'play', 'success')],
          [
            launch(s('Yakka mashq', 'Practice solo'), 'practice', 'primary'),
            launch(s('Mavzular', 'Topics'), 'topics', 'primary'),
          ],
          [back()],
        ],
      );
    case 'tournaments':
      return make(
        s('Turnirlar', 'Tournaments'),
        s(
          'Boshlanish vaqti, qatnashish shartlari va natijalarni ko‘ring.',
          'Check start times, entry requirements and results.',
        ),
        [
          [launch(s('Turnirlarni ko‘rish', 'View tournaments'), 'tournaments', 'primary')],
          [launch(s('Mavsum', 'Season'), 'season', 'primary'), alerts],
          [back()],
        ],
      );
    case 'rankings':
      return make(
        s('Reyting', 'Rankings'),
        s(
          'Umumiy va har bir mavzu bo‘yicha o‘rningizni ko‘ring.',
          'See your global rank and your position in each topic.',
        ),
        [[launch(s('Reytingni ochish', 'View rankings'), 'rankings', 'primary')], [play], [back()]],
      );
    case 'challenges':
      return make(
        s('Bellashuvlar', 'Challenges'),
        s(
          'Do‘stingiz bilan bir vaqtda yoki navbat bilan o‘ynang.',
          'Play a friend live or take turns when you’re both free.',
        ),
        [
          [launch(s('Bellashuvlarni ochish', 'My challenges'), 'challenges', 'primary')],
          [launch(s('Do‘stlik so‘rovlari', 'Friend requests'), 'friends', 'primary')],
          [back()],
        ],
      );
    case 'settings':
      return make(
        s('Sozlamalar', 'Settings'),
        s('Bot tili • O‘zbekcha', 'Bot language • English') +
          '\n' +
          s('Bildirishnomalar • ', 'Notifications • ') +
          (prefs.linked === false
            ? s('Hisobni ulang', 'Link account')
            : !prefs.pushNotifications
              ? s('O‘chiq', 'Off')
              : paused
                ? s('Pauzada', 'Paused')
                : quiet(prefs, now)
                  ? s('Sokin vaqt', 'Quiet hours')
                  : s('Yoqilgan', 'On')),
        [
          [alerts],
          [btn('🌐 ' + s('Tilni tanlash', 'Language'), 'language'), btn(s('Yordam', 'Help'), 'help')],
          [launch(s('O‘yin sozlamalari', 'Game settings'), 'settings', 'primary')],
          [back()],
        ],
      );
    case 'language':
      return make(
        s('Bot tili', 'Bot language'),
        s('Xabarlar va tugmalar tilini tanlang.', 'Choose the language for bot messages and buttons.'),
        [
          [
            btn(
              (prefs.lang === 'uz' ? '✓  ' : '') + 'O‘zbekcha',
              'lang:uz',
              prefs.lang === 'uz' ? 'success' : undefined,
            ),
            btn(
              (prefs.lang === 'en' ? '✓  ' : '') + 'English',
              'lang:en',
              prefs.lang === 'en' ? 'success' : undefined,
            ),
          ],
          [back('settings')],
        ],
      );
    case 'help':
      return make(
        s('Qanday o‘ynash kerak?', 'How to play'),
        s(
          '1. Mavzu tanlang.\n2. O‘yin turini tanlang.\n3. Vaqt tugashidan oldin javob bering.\n\nYakka mashq reytingga ta’sir qilmaydi.',
          '1. Pick a topic.\n2. Choose a game mode.\n3. Answer before time runs out.\n\nSolo practice leaves your rating unchanged.',
        ),
        [[play], [launch(s('Yakka mashq', 'Practice solo'), 'practice', 'primary')], [back()]],
      );
    case 'notifications': {
      const on = prefs.pushNotifications;
      const lines = [
        !on
          ? s('Bildirishnomalar o‘chirilgan.', 'Notifications are off.')
          : paused
            ? s('Telegram pauzasi tugaydi • ', 'Telegram paused until ') + timeNow(prefs.snoozedUntil)
            : s('Ilova va bot uchun xabarlarni tanlang.', 'Choose alerts for the app and bot.'),
        prefs.quietHoursEnabled ? s('Sokin vaqt • ', 'Quiet hours • ') + hours(prefs) : '',
      ].filter(Boolean);
      const controls = Object.entries(categories).map(([key, words]) => toggle(s(...words), key));
      return make(
        s('Bildirishnomalar', 'Notifications'),
        lines.join('\n'),
        on
          ? [
              [controls[0], controls[1]],
              [controls[2], controls[3]],
              [controls[4], controls[5]],
              [
                btn('🌙 ' + s('Sokin vaqt', 'Quiet hours'), 'quiet', 'primary'),
                btn(
                  paused ? s('Davom ettirish', 'Resume') : s('Bot pauzasi · 1 soat', 'Mute bot 1h'),
                  paused ? 'resume' : 'pause',
                  paused ? 'success' : 'primary',
                ),
              ],
              [btn(s('Barchasini o‘chirish', 'Turn all off'), 'set:pushNotifications:0', 'danger')],
              [back('settings')],
            ]
          : [
              [
                btn(
                  s('Bildirishnomalarni yoqish', 'Turn notifications on'),
                  'set:pushNotifications:1',
                  'success',
                ),
              ],
              [back('settings')],
            ],
      );
    }
    case 'quiet': {
      const hourRow = (k, label) => [
        btn('−', 'hour:' + k + ':' + ((prefs[k] + 23) % 24)),
        btn(label + '  ' + clock(prefs[k] + 5), 'clock'),
        btn('+', 'hour:' + k + ':' + ((prefs[k] + 1) % 24)),
      ];
      return make(
        s('Sokin vaqt', 'Quiet hours'),
        s('Toshkent vaqti • UTC+5', 'Tashkent time • UTC+5') +
          '\n' +
          (prefs.quietHoursEnabled
            ? s(
                'Bu vaqtda ilova va bot bildirishnomalari jim turadi.',
                'App and bot alerts stay quiet during these hours.',
              )
            : s('Sokin vaqt o‘chirilgan.', 'Quiet hours are off.')),
        [
          [
            btn(
              prefs.quietHoursEnabled ? s('✓  Yoqilgan', '✓  Enabled') : s('Yoqish', 'Enable quiet hours'),
              'set:quietHoursEnabled:' + (prefs.quietHoursEnabled ? 0 : 1),
              prefs.quietHoursEnabled ? 'success' : 'primary',
            ),
          ],
          ...(prefs.quietHoursEnabled
            ? [hourRow('quietHoursStart', s('Dan', 'From')), hourRow('quietHoursEnd', s('Gacha', 'Until'))]
            : []),
          [back('notifications')],
        ],
      );
    }
    default:
      return main();
  }
}
