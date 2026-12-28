import fs from "node:fs/promises";
import { createHmac } from "node:crypto";
const uploadMimeTypes = new Set(["image/jpeg","image/png","image/webp","video/mp4","video/quicktime","video/webm"]);
const RATE_LIMIT_UPSERT = `
INSERT INTO public.loopit_rate_limit_counters AS counter
(identity_hash,scope,window_started_at,expires_at,request_count)
VALUES ($1,$2,statement_timestamp(),statement_timestamp()+($3::double precision*INTERVAL '1 millisecond'),1)
ON CONFLICT (identity_hash,scope) DO UPDATE SET
window_started_at=CASE WHEN counter.expires_at<=statement_timestamp() THEN statement_timestamp() ELSE counter.window_started_at END,
expires_at=CASE WHEN counter.expires_at<=statement_timestamp() THEN statement_timestamp()+($3::double precision*INTERVAL '1 millisecond') ELSE counter.expires_at END,
request_count=CASE WHEN counter.expires_at<=statement_timestamp() THEN 1 ELSE LEAST(counter.request_count+1,$4::integer+1) END
RETURNING request_count,expires_at
`;
export function hashRateLimitIdentity(identity,secret){
 if(typeof identity!=="string"||!identity||typeof secret!=="string"||secret.length<32)throw new Error("A non-empty rate-limit identity and server secret of at least 32 characters are required");
 return createHmac("sha256",secret).update(identity,"utf8").digest();
}
function getRequestIdentity(req){
 const id=req.authUser?.authUserId||req.user?.authUserId||req.user?.id||req.user?.sub;
 if(id)return `user:${String(id)}`;
 // Never key by bearer token or cookie: rotating sessions must not reset account quotas.
 return `ip:${String(req.ip||req.socket?.remoteAddress||"unknown")}`;
}
function getScope(req,scope){
 if(scope)return scope;
 const route=typeof req.route?.path==="string"?req.route.path:(req.path||"/");
 return `${req.method||"ALL"}:${req.baseUrl||""}${route}`;
}
export async function consumeRateLimit({queryable,hashSecret,identity,scope,windowMs,max}){
 if(!queryable||typeof queryable.query!=="function")throw new Error("PostgreSQL queryable is required for shared rate limiting");
 if(!Number.isSafeInteger(windowMs)||windowMs<1||!Number.isSafeInteger(max)||max<1||max>2_000_000_000)throw new Error("Rate-limit window and maximum must be valid positive integers");
 if(typeof hashSecret!=="string"||hashSecret.length<32)throw new Error("Rate-limit hashing requires a server secret of at least 32 characters");
 if(typeof scope!=="string"||!scope||scope.length>160)throw new Error("Rate-limit scope must contain between 1 and 160 characters");
 const identityHash=hashRateLimitIdentity(identity,hashSecret);
 const result=await queryable.query(RATE_LIMIT_UPSERT,[identityHash,scope,windowMs,max]);
 const row=result.rows?.[0];
 if(!row)throw new Error("Missing rate-limit result");
 const allowed=row.request_count<=max;
 const retryAfter=allowed?0:Math.max(1,Math.ceil((new Date(row.expires_at).getTime()-Date.now())/1000));
 return{allowed,retryAfter};
}

export function rateLimit({queryable,hashSecret,windowMs,max,scope}){
 if(!queryable||typeof queryable.query!=="function")throw new Error("PostgreSQL queryable is required for shared rate limiting");
 if(!Number.isSafeInteger(windowMs)||windowMs<1||!Number.isSafeInteger(max)||max<1||max>2_000_000_000)throw new Error("Rate-limit window and maximum must be valid positive integers");
 if(typeof hashSecret!=="string"||hashSecret.length<32)throw new Error("Rate-limit hashing requires a server secret of at least 32 characters");
 if(scope!==undefined&&(typeof scope!=="string"||!scope||scope.length>160))throw new Error("Rate-limit scope must contain between 1 and 160 characters");
 return async(req,res,next)=>{
  let outcome;
  try{
   outcome=await consumeRateLimit({queryable,hashSecret,identity:getRequestIdentity(req),scope:getScope(req,scope),windowMs,max});
  }catch{
   res.setHeader("Retry-After","5");
   return res.status(503).json({code:"RATE_LIMIT_UNAVAILABLE",error:"Request protection is temporarily unavailable. Please retry shortly."});
  }
  if(!outcome.allowed){
   res.setHeader("Retry-After",String(outcome.retryAfter));
   return res.status(429).json({code:"RATE_LIMIT_EXCEEDED",error:"Too many requests; try again later."});
  }
  return next();
 };
}

export async function assertRateLimitSchema(queryable){
  await queryable.query(
    "SELECT identity_hash,scope,window_started_at,expires_at,request_count FROM public.loopit_rate_limit_counters LIMIT 0"
  );
  const result = await queryable.query(`
    SELECT
      has_table_privilege(current_user, 'public.loopit_rate_limit_counters', 'SELECT') AS can_select,
      has_table_privilege(current_user, 'public.loopit_rate_limit_counters', 'INSERT') AS can_insert,
      has_table_privilege(current_user, 'public.loopit_rate_limit_counters', 'UPDATE') AS can_update,
      has_table_privilege(current_user, 'public.loopit_rate_limit_counters', 'DELETE') AS can_delete,
      (relation.relowner = role.oid OR role.rolsuper OR role.rolbypassrls) AS bypasses_rls,
      relation.relrowsecurity AS rls_enabled
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    JOIN pg_roles AS role ON role.rolname = current_user
    WHERE namespace.nspname = 'public'
      AND relation.relname = 'loopit_rate_limit_counters'
      AND relation.relkind IN ('r', 'p')
  `);
  const access = result.rows?.[0];
  const missing = ['SELECT', 'INSERT', 'UPDATE', 'DELETE']
    .filter((privilege) => !access?.[`can_${privilege.toLowerCase()}`]);
  if (!access) throw new Error("Rate-limit counter table is missing or is not a regular table");
  if (missing.length > 0) {
    throw new Error(`API database role is missing ${missing.join(', ')} privilege(s) on public.loopit_rate_limit_counters`);
  }
  if (!access.bypasses_rls) {
    throw new Error("API database role does not own the rate-limit table or bypass row-level security");
  }
  if (!access.rls_enabled) {
    throw new Error("Row-level security must remain enabled on public.loopit_rate_limit_counters");
  }
}
export async function cleanupExpiredRateLimits(queryable,{batchSize=5000}={}){
 if(!queryable||typeof queryable.query!=="function"||!Number.isSafeInteger(batchSize)||batchSize<1||batchSize>50000)throw new Error("PostgreSQL queryable and valid cleanup batch size are required");
 const result=await queryable.query(`WITH cleanup_lock AS MATERIALIZED(
 SELECT pg_try_advisory_xact_lock(hashtextextended('loopit:rate-limit-cleanup',0)) AS acquired
),expired AS MATERIALIZED(
 SELECT counter.ctid FROM public.loopit_rate_limit_counters counter CROSS JOIN cleanup_lock
 WHERE cleanup_lock.acquired AND counter.expires_at<=statement_timestamp()
 ORDER BY counter.expires_at LIMIT $1 FOR UPDATE OF counter SKIP LOCKED
)
DELETE FROM public.loopit_rate_limit_counters counter USING expired
WHERE counter.ctid=expired.ctid RETURNING 1`,[batchSize]);
 return result.rowCount||0;
}
export function startRateLimitCleanup(queryable,{intervalMs=60000,batchSize=5000}={}){
 if(!Number.isSafeInteger(intervalMs)||intervalMs<10000)throw new Error("Cleanup interval must be at least 10 seconds");
 let running=false;
 const timer=setInterval(async()=>{if(running)return;running=true;try{await cleanupExpiredRateLimits(queryable,{batchSize});}catch{/* Retry next pass. */}finally{running=false;}},intervalMs);
 timer.unref?.();return()=>clearInterval(timer);
}
export function acceptsUploadMime(mimeType){return uploadMimeTypes.has(mimeType);}
export async function inspectMediaFile(filePath,declaredMimeType){
 const file=await fs.open(filePath,"r");
 try{const header=Buffer.alloc(16);const{bytesRead}=await file.read(header,0,header.length,0);return matchesMediaSignature(header.subarray(0,bytesRead),declaredMimeType);}
 finally{await file.close();}
}
export function matchesMediaSignature(bytes,declaredMimeType){
 return(
 (declaredMimeType==="image/jpeg"&&bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)||
 (declaredMimeType==="image/png"&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||
 (declaredMimeType==="image/webp"&&bytes.length>=12&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP")||
 ((declaredMimeType==="video/mp4"||declaredMimeType==="video/quicktime")&&bytes.length>=12&&bytes.toString("ascii",4,8)==="ftyp")||
 (declaredMimeType==="video/webm"&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))
 );
}
