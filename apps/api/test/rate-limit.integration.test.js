import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import test, { after, before } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { assertRateLimitSchema, cleanupExpiredRateLimits, consumeRateLimit, hashRateLimitIdentity, rateLimit } from "../src/security.js";

const databaseUrl=process.env.MIGRATION_TEST_DATABASE_URL;
const parsedUrl=databaseUrl?new URL(databaseUrl):null;
const enabled=Boolean(parsedUrl&&["localhost","127.0.0.1","::1"].includes(parsedUrl.hostname));
const skipReason="Requires disposable local MIGRATION_TEST_DATABASE_URL.";
const databaseName=`loopit_rate_limit_test_${process.pid}`;
const hashSecret="local-integration-rate-limit-secret-32-characters";
let pool;
let admin;
let instanceDatabaseUrl;
let apiRoleName;

before(async()=>{
 if(!enabled)return;
 admin=new pg.Client({connectionString:databaseUrl});
 await admin.connect();
 await admin.query(`CREATE DATABASE ${databaseName}`);
 const target=new URL(databaseUrl);target.pathname=`/${databaseName}`;
 instanceDatabaseUrl=target.toString();
 pool=new pg.Pool({connectionString:instanceDatabaseUrl,max:8});
 const sql=await readFile(new URL("../migrations/004_shared_rate_limits.sql",import.meta.url),"utf8");
 await pool.query(sql);
 await assertRateLimitSchema(pool);
 apiRoleName=`loopit_rate_limit_api_${process.pid}`;
 await admin.query(`CREATE ROLE ${apiRoleName} NOLOGIN`);
});
after(async()=>{
 await pool?.end();
 if(admin){if(apiRoleName)await admin.query(`DROP ROLE IF EXISTS ${apiRoleName}`).catch(()=>{});await admin.query(`DROP DATABASE IF EXISTS ${databaseName}`);await admin.end();}
});

async function openApiInstance({scope,windowMs=60000,max=2,queryable}={}){
 const ownsPool=!queryable;
 const limiterPool=queryable||new pg.Pool({connectionString:instanceDatabaseUrl,max:4});
 const app=express();
 app.use((req,_res,next)=>{
  const user=req.get("x-loopit-test-user");if(user)req.authUser={authUserId:user};
  const ip=req.get("x-loopit-test-ip");if(ip)Object.defineProperty(req,"ip",{configurable:true,value:ip});
  next();
 });
 app.use(rateLimit({queryable:limiterPool,hashSecret,windowMs,max,scope}));
 app.get("/resource",(_req,res)=>res.json({ok:true}));
 const server=createServer(app);
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 return{url:`http://127.0.0.1:${server.address().port}`,close:async()=>{await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));if(ownsPool)await limiterPool.end();}};
}
async function get(api,{user,ip}={}){
 const headers={};if(user)headers["x-loopit-test-user"]=user;if(ip)headers["x-loopit-test-ip"]=ip;
 return fetch(`${api.url}/resource`,{headers});
}

test("two API instances share the same PostgreSQL rate-limit counter",{skip:!enabled&&skipReason},async()=>{
 const a=await openApiInstance({scope:"integration:two-instances",max:2});
 const b=await openApiInstance({scope:"integration:two-instances",max:2});
 try{
  assert.equal((await get(a,{user:"shared-user"})).status,200);
  assert.equal((await get(b,{user:"shared-user"})).status,200);
  const blocked=await get(a,{user:"shared-user"});
  assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get("retry-after"))>=1);
 }finally{await Promise.all([a.close(),b.close()]);}
});

test("socket event counters are shared across independent API database pools", { skip: !enabled && skipReason }, async () => {
  const a = new pg.Pool({ connectionString: instanceDatabaseUrl, max: 2 });
  const b = new pg.Pool({ connectionString: instanceDatabaseUrl, max: 2 });
  try {
    const first = await consumeRateLimit({
      queryable: a, hashSecret, identity: "user:socket-shared-user",
      scope: "socket:events", windowMs: 60_000, max: 1
    });
    const second = await consumeRateLimit({
      queryable: b, hashSecret, identity: "user:socket-shared-user",
      scope: "socket:events", windowMs: 60_000, max: 1
    });
    assert.equal(first.allowed, true);
    assert.equal(second.allowed, false);
    assert.ok(second.retryAfter >= 1);
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
});

test("different authenticated users receive independent counters",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:independent-users",max:1});
 try{
  assert.equal((await get(api,{user:"user-alpha"})).status,200);
  assert.equal((await get(api,{user:"user-bravo"})).status,200);
  assert.equal((await get(api,{user:"user-alpha"})).status,429);
 }finally{await api.close();}
});

test("concurrent requests cannot exceed the shared quota",{skip:!enabled&&skipReason},async()=>{
 const a=await openApiInstance({scope:"integration:concurrent",max:7});
 const b=await openApiInstance({scope:"integration:concurrent",max:7});
 try{
  const responses=await Promise.all(Array.from({length:30},(_,i)=>get(i%2?a:b,{user:"concurrent-user"})));
  assert.equal(responses.filter(r=>r.status===200).length,7);
  assert.equal(responses.filter(r=>r.status===429).length,23);
 }finally{await Promise.all([a.close(),b.close()]);}
});

test("expired windows reset their counters",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:expired-window",max:1}),user="expired-window-user";
 try{
  assert.equal((await get(api,{user})).status,200);
  const digest=hashRateLimitIdentity(`user:${user}`,hashSecret);
  await pool.query("UPDATE public.loopit_rate_limit_counters SET window_started_at=statement_timestamp()-INTERVAL '2 seconds',expires_at=statement_timestamp()-INTERVAL '1 second' WHERE identity_hash=$1 AND scope=$2",[digest,"integration:expired-window"]);
  assert.equal((await get(api,{user})).status,200);
 }finally{await api.close();}
});

test("anonymous requests share IP quotas across API instances",{skip:!enabled&&skipReason},async()=>{
 const a=await openApiInstance({scope:"integration:anonymous",max:1}),b=await openApiInstance({scope:"integration:anonymous",max:1});
 try{
  assert.equal((await get(a,{ip:"203.0.113.8"})).status,200);
  assert.equal((await get(b,{ip:"203.0.113.8"})).status,429);
  assert.equal((await get(b,{ip:"203.0.113.9"})).status,200);
 }finally{await Promise.all([a.close(),b.close()]);}
});

test("429 responses include a positive Retry-After value",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:retry-after",max:1,windowMs:30000});
 try{
  assert.equal((await get(api,{user:"retry-after-user"})).status,200);
  const response=await get(api,{user:"retry-after-user"});
  assert.equal(response.status,429);
  const seconds=Number(response.headers.get("retry-after"));assert.ok(seconds>=1&&seconds<=30);
 }finally{await api.close();}
});

test("database errors fail closed instead of allowing requests",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:database-error",queryable:{async query(){throw new Error("simulated database failure");}}});
 try{
  const response=await get(api,{user:"database-error-user"});
  assert.equal(response.status,503);assert.equal(response.headers.get("retry-after"),"5");
  assert.equal((await response.json()).code,"RATE_LIMIT_UNAVAILABLE");
 }finally{await api.close();}
});

test("only HMAC identity digests are stored, never raw identifiers",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:hashed-identities",max:2}),user="private-user-id-should-not-be-stored";
 try{
  assert.equal((await get(api,{user})).status,200);
  const digest=hashRateLimitIdentity(`user:${user}`,hashSecret);
  const stored=await pool.query("SELECT identity_hash,scope,window_started_at,expires_at,request_count FROM public.loopit_rate_limit_counters WHERE scope=$1",["integration:hashed-identities"]);
  assert.equal(stored.rowCount,1);assert.equal(stored.rows[0].identity_hash.length,32);
  assert.deepEqual(stored.rows[0].identity_hash,digest);assert.notDeepEqual(stored.rows[0].identity_hash,Buffer.from(user));
  const cols=await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='loopit_rate_limit_counters' ORDER BY ordinal_position");
  assert.deepEqual(cols.rows.map(r=>r.column_name),["identity_hash","scope","window_started_at","expires_at","request_count"]);
 }finally{await api.close();}
});

test("cleanup removes expired rows in bounded batches",{skip:!enabled&&skipReason},async()=>{
 const api=await openApiInstance({scope:"integration:cleanup",max:1}),user="cleanup-user";
 try{
  assert.equal((await get(api,{user})).status,200);
  const digest=hashRateLimitIdentity(`user:${user}`,hashSecret);
  await pool.query("UPDATE public.loopit_rate_limit_counters SET window_started_at=statement_timestamp()-INTERVAL '2 seconds',expires_at=statement_timestamp()-INTERVAL '1 second' WHERE identity_hash=$1 AND scope=$2",[digest,"integration:cleanup"]);
  assert.equal(await cleanupExpiredRateLimits(pool,{batchSize:10}),1);
  const remaining=await pool.query("SELECT COUNT(*)::int AS count FROM public.loopit_rate_limit_counters WHERE identity_hash=$1 AND scope=$2",[digest,"integration:cleanup"]);
  assert.equal(remaining.rows[0].count,0);
 }finally{await api.close();}
});


test("a separate non-owner API role cannot use the rate-limit table without explicit reviewed access", { skip: !enabled && skipReason }, async () => {
 const privileges = await pool.query(`
  SELECT
   has_table_privilege($1,'public.loopit_rate_limit_counters','SELECT') AS can_select,
   has_table_privilege($1,'public.loopit_rate_limit_counters','INSERT') AS can_insert,
   has_table_privilege($1,'public.loopit_rate_limit_counters','UPDATE') AS can_update,
   has_table_privilege($1,'public.loopit_rate_limit_counters','DELETE') AS can_delete
 `, [apiRoleName]);
 assert.deepEqual(privileges.rows[0], {
  can_select: false, can_insert: false, can_update: false, can_delete: false
 });
 const client = await pool.connect();
 try {
  await client.query(`SET ROLE "${apiRoleName}"`);
  await assert.rejects(
   () => assertRateLimitSchema(client),
   /missing SELECT, INSERT, UPDATE, DELETE privilege\(s\)/
  );
  await assert.rejects(() => client.query("SELECT * FROM public.loopit_rate_limit_counters"), (error) => error.code === "42501");
  await assert.rejects(() => client.query("INSERT INTO public.loopit_rate_limit_counters (identity_hash,scope,window_started_at,expires_at,request_count) VALUES (decode(repeat('00',32),'hex'),'permission-test',now(),now()+INTERVAL '1 minute',1)"), (error) => error.code === "42501");
  await assert.rejects(() => client.query("UPDATE public.loopit_rate_limit_counters SET request_count=2"), (error) => error.code === "42501");
  await assert.rejects(() => client.query("DELETE FROM public.loopit_rate_limit_counters"), (error) => error.code === "42501");
 } finally {
  await client.query("RESET ROLE").catch(()=>{});
  client.release();
 }
});


test("startup gate rejects a rate-limit table with row-level security disabled", { skip: !enabled && skipReason }, async () => {
 await pool.query("ALTER TABLE public.loopit_rate_limit_counters DISABLE ROW LEVEL SECURITY");
 try {
  await assert.rejects(
   () => assertRateLimitSchema(pool),
   /Row-level security must remain enabled/
  );
 } finally {
  await pool.query("ALTER TABLE public.loopit_rate_limit_counters ENABLE ROW LEVEL SECURITY");
 }
 await assertRateLimitSchema(pool);
});
