const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../../build/main/admin.js');
const { rpcGetHomeConfig, rpcAdminListHomeSections, rpcAdminListBanners } = require('../../build/main/home-page.js');

function fixture() {
  return {
    sqlQuery(sql) {
      if (sql.includes('FROM home_sections')) {
        assert.match(sql, /config::text AS config_json/);
        return [{id:'section-id',section_key:'quick_match',name:'Quick match',is_visible:true,display_order:1,
          config:[123,125], config_json:JSON.stringify({title:'Bilimlar', nested:{enabled:true}})}];
      }
      if (sql.includes('FROM home_banners')) {
        assert.match(sql, /action_data::text AS action_data_json/);
        return [{id:'banner-id',title:'Explore',action_type:'category',action_url:'category-id',
          action_data:[123,125],action_data_json:JSON.stringify({categoryKey:'grammar',label:'Oʻrganish'})}];
      }
      return [];
    },
  };
}
test('player Home returns JSON objects rather than PostgreSQL JSONB byte arrays', () => {
  const data=JSON.parse(rpcGetHomeConfig({}, {}, fixture(), '{}'));
  assert.deepEqual(data.sections[0].config,{title:'Bilimlar',nested:{enabled:true}});
  assert.deepEqual(data.banners[0].actionData,{categoryKey:'grammar',label:'Oʻrganish'});
});
test('admin Home sections and banners expose the same decoded configuration', t => {
  t.mock.method(admin,'requireAdminCapability',()=>({telegramId:42}));
  const sections=JSON.parse(rpcAdminListHomeSections({userId:'admin'}, {}, fixture(), '{}')).sections;
  const banners=JSON.parse(rpcAdminListBanners({userId:'admin'}, {}, fixture(), '{}')).banners;
  assert.deepEqual(sections[0].config,{title:'Bilimlar',nested:{enabled:true}});
  assert.deepEqual(banners[0].actionData,{categoryKey:'grammar',label:'Oʻrganish'});
});
