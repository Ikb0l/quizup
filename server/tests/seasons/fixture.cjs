const {Pool}=require('pg');const {randomUUID}=require('node:crypto');const fs=require('node:fs');const path=require('node:path');
async function createSeasonFixture(url=process.env.SEASON_TEST_DATABASE_URL,{through=Infinity}={}){
 if(!url)throw Error('SEASON_TEST_DATABASE_URL required');const u=new URL(url);
 if(!['127.0.0.1','localhost'].includes(u.hostname)||u.pathname!=='/capacity_seasons_test')throw Error('Disposable local seasons database required');
 const schema='seasons_qa_'+randomUUID().replaceAll('-','');
 const admin=new Pool({connectionString:url,max:1});await admin.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await admin.query('CREATE SCHEMA '+schema);
 const pool=new Pool({connectionString:url,max:6,options:'-c search_path='+schema+',public'});
 await pool.query(`CREATE TABLE app_schema_migrations(name text,checksum text,status text);
 CREATE TABLE season_worker_stages(stage text PRIMARY KEY,attempted_at timestamptz,succeeded_at timestamptz,last_error text);
 CREATE TABLE users(id uuid PRIMARY KEY,username text,metadata jsonb NOT NULL DEFAULT '{}',disable_time timestamptz NOT NULL DEFAULT to_timestamp(0));
 CREATE TABLE storage(collection text,key text,user_id uuid,value jsonb,version text,update_time timestamptz DEFAULT now(),PRIMARY KEY(collection,key,user_id));
 CREATE TABLE user_bans(user_id uuid,is_active boolean,is_permanent boolean,expires_at timestamptz);
 CREATE TABLE categories(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category_key text UNIQUE,name text,is_active boolean DEFAULT true,rating_policy text DEFAULT 'global',rating_policy_version integer DEFAULT 1,parent_id uuid,questions_per_match integer DEFAULT 3,min_questions_required integer DEFAULT 3);
 CREATE TABLE questions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),category text,is_active boolean DEFAULT true,selection_valid boolean DEFAULT true);
 CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid);
 CREATE TABLE seasons(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_number integer UNIQUE NOT NULL,name varchar(100) NOT NULL,start_date timestamptz NOT NULL,end_date timestamptz NOT NULL,is_active boolean DEFAULT false,rewards_distributed boolean DEFAULT false,reward_config jsonb DEFAULT '{}',created_at timestamptz DEFAULT now());
 CREATE TABLE ranked_reset_control(singleton boolean PRIMARY KEY DEFAULT true,active boolean DEFAULT false);INSERT INTO ranked_reset_control(singleton) VALUES(true);
 CREATE TABLE accepted_match_results(match_id text PRIMARY KEY,input jsonb,result jsonb,completed boolean DEFAULT false,retry_at timestamptz,updated_at timestamptz DEFAULT now(),attempts integer DEFAULT 0);
 CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,type text,title text,body text,data jsonb,action_url text);
 CREATE FUNCTION competition_number(value jsonb) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$SELECT CASE WHEN jsonb_typeof(value)='number' THEN (value#>>'{}')::numeric END$$;
 CREATE FUNCTION competition_account_eligible(player uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM users WHERE id=player AND disable_time=to_timestamp(0) AND coalesce(metadata->>'isBot','false')<>'true') AND NOT EXISTS(SELECT 1 FROM user_bans WHERE user_id=player AND is_active AND(is_permanent OR expires_at IS NULL OR expires_at>now()))$$;`);
 for(const n of [120,121,122,123,124,127].filter(n=>n<=through)){const file=fs.readdirSync(path.resolve(__dirname,'../../migrations')).find(x=>x.startsWith(n+'_'));try{await pool.query(fs.readFileSync(path.resolve(__dirname,'../../migrations',file),'utf8'));}catch(e){e.message=file+': '+e.message;throw e;}}
 // Current RPC previews use the set-based account reader from migration 165.
 // Keep the rest of this minimal fixture on its intentional legacy domain schema.
 if(through>=165){const population=fs.readFileSync(path.resolve(__dirname,'../../migrations/165_season_population_reads.sql'),'utf8').split('CREATE OR REPLACE FUNCTION season_validation')[0];await pool.query(population);}
 // Current RPCs exclude reviewed removals (migration 178). The full removal
 // workflow is exercised separately against the fully migrated database.
 if(through>=178)await pool.query('ALTER TABLE seasons ADD COLUMN removed_from_app_at timestamptz');
 // Exercise the current correction diff with the isolated domain tables.
 if(through>=189){const source=fs.readFileSync(path.resolve(__dirname,'../../migrations/189_season_correction_followup.sql'),'utf8');
  const preview=source.match(/CREATE OR REPLACE FUNCTION season_correction_preview_before_removal\([\s\S]*?END \$\$;/)[0];
  await pool.query(preview.replace('season_correction_preview_before_removal(', 'season_correction_preview('));}
 // Exercise the current accounting functions. The reduced schema omits
 // migration 178's public visibility wrapper and its intermediate name.
 if(through>=201){
  const source=fs.readFileSync(path.resolve(__dirname,'../../migrations/201_season_settlement_recovery.sql'),'utf8');
  await pool.query(source.replace('season_review_case_before_removal(', 'season_review_case('));
 }
 return {pool,schema,async close(){await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();}};
}
module.exports={createSeasonFixture};
