// Local UI preview content. Never run by migrations or deployment scripts.
// Run: node scripts/seed-local-topic-preview.cjs
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const { Client } = require('../server/node_modules/pg');

// Correct answer is first here; the match runtime shuffles the options.
const packs = [
  ['english', 'English Grammar', '📖', [
    ['beginner', 'Beginner', [
      ['Choose the correct sentence.', ['She is a teacher.', 'She are a teacher.', 'She am a teacher.', 'She be a teacher.']],
      ['What is the plural of "child"?', ['Children', 'Childs', 'Childes', 'Childrens']],
    ]],
    ['intermediate', 'Intermediate', [
      ['Complete: I have lived here ___ 2020.', ['since', 'for', 'during', 'by']],
      ['Complete: If it rains, we ___ indoors.', ['will stay', 'would stayed', 'staying', 'has stayed']],
    ]],
    ['advanced', 'Advanced', [
      ['Complete: Had I known, I ___ helped.', ['would have', 'will have', 'have', 'had']],
      ['Complete: No sooner had she arrived ___ the meeting began.', ['than', 'when', 'then', 'that']],
    ]],
  ]],
  ['math', 'Mathematics', '🔢', [
    ['arithmetic', 'Arithmetic', [
      ['What is 7 × 8?', ['56', '54', '64', '48']],
      ['What is 144 ÷ 12?', ['12', '14', '10', '16']],
    ]],
    ['fractions', 'Fractions', [
      ['What is 1/2 + 1/4?', ['3/4', '2/6', '1/8', '1/4']],
      ['Which fraction equals 0.5?', ['1/2', '1/5', '2/5', '5/2']],
    ]],
    ['algebra', 'Algebra', [
      ['If x + 5 = 12, what is x?', ['7', '5', '12', '17']],
      ['If 3x = 18, what is x?', ['6', '9', '15', '21']],
    ]],
    ['geometry', 'Geometry', [
      ['How many sides does a hexagon have?', ['6', '5', '7', '8']],
      ['What is the sum of the interior angles of a triangle?', ['180°', '90°', '270°', '360°']],
    ]],
    ['percentages', 'Percentages', [
      ['What is 10% of 200?', ['20', '10', '2', '100']],
      ['What is 25% of 80?', ['20', '25', '40', '60']],
    ]],
  ]],
  ['geography', 'World Geography', '🌍', [
    ['asia', 'Asia', [
      ['What is the capital of Japan?', ['Tokyo', 'Seoul', 'Beijing', 'Bangkok']],
      ['Which continent is Mongolia in?', ['Asia', 'Europe', 'Africa', 'South America']],
    ]],
    ['europe', 'Europe', [
      ['What is the capital of France?', ['Paris', 'Rome', 'Madrid', 'Berlin']],
      ['Which country is shaped like a boot?', ['Italy', 'Portugal', 'Norway', 'Poland']],
    ]],
    ['africa', 'Africa', [
      ['Which continent contains most of the Sahara Desert?', ['Africa', 'Asia', 'Europe', 'Australia']],
      ['What is the capital of Kenya?', ['Nairobi', 'Cairo', 'Accra', 'Dakar']],
    ]],
    ['north_america', 'North America', [
      ['What is the capital of Canada?', ['Ottawa', 'Toronto', 'Vancouver', 'Montreal']],
      ['Which country borders the United States to the south?', ['Mexico', 'Canada', 'Brazil', 'Cuba']],
    ]],
    ['south_america', 'South America', [
      ['Which country contains the city of Rio de Janeiro?', ['Brazil', 'Chile', 'Peru', 'Argentina']],
      ['Which mountain range follows the western edge of South America?', ['Andes', 'Alps', 'Himalayas', 'Rockies']],
    ]],
    ['oceania', 'Oceania', [
      ['What is the capital of Australia?', ['Canberra', 'Sydney', 'Melbourne', 'Perth']],
      ['Which country contains the cities of Auckland and Wellington?', ['New Zealand', 'Australia', 'Fiji', 'Samoa']],
    ]],
    ['oceans', 'Oceans', [
      ['Which is the largest ocean?', ['Pacific', 'Atlantic', 'Indian', 'Arctic']],
      ['Which ocean lies between eastern Africa and western Australia?', ['Indian', 'Atlantic', 'Arctic', 'Southern']],
    ]],
    ['uzbekistan', 'Uzbekistan', [
      ['What is the capital of Uzbekistan?', ['Tashkent', 'Samarkand', 'Bukhara', 'Nukus']],
      ['Which city is home to Registan Square?', ['Samarkand', 'Tashkent', 'Andijan', 'Termez']],
    ]],
  ]],
  ['biology', 'Biology', '🌱', [
    ['basics', 'Living Things', [
      ['Which gas do plants absorb during photosynthesis?', ['Carbon dioxide', 'Helium', 'Hydrogen', 'Neon']],
      ['Which organ pumps blood around the human body?', ['Heart', 'Liver', 'Stomach', 'Lung']],
    ]],
  ]],
  ['space', 'Space & Planets', '🪐', null, [
    ['Which planet is known as the Red Planet?', ['Mars', 'Venus', 'Jupiter', 'Mercury']],
    ['What is the name of Earth\'s natural satellite?', ['The Moon', 'Titan', 'Europa', 'Phobos']],
  ]],
  ['technology', 'Technology', '💻', null, [
    ['What does CPU stand for?', ['Central Processing Unit', 'Computer Power Utility', 'Central Program Upload', 'Control Panel Unit']],
    ['Which device is used to type text into a computer?', ['Keyboard', 'Monitor', 'Speaker', 'Printer']],
  ]],
  ['sports', 'Sports', '⚽', null, [
    ['How many players does a football team normally have on the pitch at the start?', ['11', '7', '9', '13']],
    ['Which sport uses a shuttlecock?', ['Badminton', 'Tennis', 'Basketball', 'Volleyball']],
  ]],
];

async function main() {
  const container = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }))[0];
  if (container.Config.Labels['com.docker.compose.project'] !== 'beneficial-knowledge-wsl'
    || !container.NetworkSettings.Ports['5432/tcp']?.some(p => p.HostIp === '127.0.0.1' && p.HostPort === '5433')) {
    throw new Error('Expected the isolated WSL database on 127.0.0.1:5433.');
  }
  const env = Object.fromEntries(readFileSync(resolve(__dirname, '../.env.wsl'), 'utf8').split(/\r?\n/)
    .filter(line => line && !line.startsWith('#') && line.includes('='))
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  const db = new Client({ host: '127.0.0.1', port: 5433, database: 'nakama', user: 'postgres', password: env.POSTGRES_PASSWORD });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '5s'");
    let categoriesAdded = 0;
    let questionsAdded = 0;
    async function category(key, name, icon, parent, order) {
      const result = await db.query(`INSERT INTO categories
        (category_key,name,description,icon,parent_id,min_questions_required,questions_per_match,display_order,rating_policy)
        VALUES ($1,$2,$3,$4,$5,2,2,$6,$7) ON CONFLICT(category_key) DO NOTHING RETURNING id`,
      [key, name, 'Local preview content for testing topic selection. Two questions per match.', icon, parent, order, parent ? 'inherit' : 'topic']);
      categoriesAdded += result.rowCount;
      return result.rows[0]?.id || (await db.query('SELECT id FROM categories WHERE category_key=$1', [key])).rows[0].id;
    }
    async function questions(key, id, items) {
      for (const [i, [text, options]] of items.entries()) {
        const result = await db.query(`INSERT INTO questions
          (category,category_id,difficulty,question_text,options,correct_index,question_type,source_reference,seed_source_key)
          VALUES ($1,$2,'easy',$3,$4,0,'mcq','Local topic selection preview',$5)
          ON CONFLICT(seed_source_key) DO NOTHING`, [key, id, text, JSON.stringify(options), `${key}:${i + 1}`]);
        questionsAdded += result.rowCount;
      }
    }
    for (const [i, [slug, name, icon, children, items]] of packs.entries()) {
      const key = `ui_preview_${slug}`;
      const id = await category(key, name, icon, null, 100 + i);
      if (children) {
        for (const [j, [childSlug, childName, childItems]] of children.entries()) {
          const childKey = `${key}_${childSlug}`;
          const childId = await category(childKey, childName, icon, id, j);
          await questions(childKey, childId, childItems);
        }
      } else await questions(key, id, items);
    }
    const invalid = await db.query("SELECT id FROM questions WHERE starts_with(category,'ui_preview_') AND NOT selection_valid");
    if (invalid.rowCount) throw new Error('Preview questions failed selection validation.');
    await db.query('COMMIT');
    console.log(`Local preview added: ${categoriesAdded} categories and ${questionsAdded} questions.`);
    console.log('7 topics; English Grammar: 3 subtopics; Mathematics: 5; World Geography: 8; Biology: 1.');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
