import test from "node:test";
import express from "express";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { acceptsUploadMime, inspectMediaFile, rateLimit, hashRateLimitIdentity } from "../src/security.js";
import { createHmac } from "node:crypto";
import { verifyStripeSignature } from "../src/payments.js";

test("upload allow-list excludes unapproved content types", () => {
  assert.equal(acceptsUploadMime("video/mp4"), true);
  assert.equal(acceptsUploadMime("image/png"), true);
  assert.equal(acceptsUploadMime("text/html"), false);
});

test("upload signature must match the declared media type", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "loopit-media-test-"));
  const file = path.join(directory, "media");
  try {
    await fs.writeFile(file, Buffer.from([0xff, 0xd8, 0xff, 0x00]));
    assert.equal(await inspectMediaFile(file, "image/jpeg"), true);
    assert.equal(await inspectMediaFile(file, "image/png"), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

function createFakeRateLimitStore() {
 const windows=new Map();
 return {async query(_sql,[identityHash,scope,windowMs,max]){
  const key=`${identityHash.toString("hex")}:${scope}`,now=Date.now(),current=windows.get(key);
  const next=!current||current.expiresAt<=now?{count:1,expiresAt:now+windowMs}:{count:Math.min(current.count+1,max+1),expiresAt:current.expiresAt};
  windows.set(key,next);return{rows:[{request_count:next.count,expires_at:new Date(next.expiresAt)}]};
 }};
}
function responseRecorder(){return{statusCode:200,headers:{},body:null,setHeader(n,v){this.headers[n]=v;},status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};}

test("authenticated quotas use stable user IDs across sessions and IP changes",async()=>{
 const middleware=rateLimit({queryable:createFakeRateLimitStore(),hashSecret:"unit-test-rate-limit-secret-32-characters",windowMs:60000,max:1,scope:"unit:write"});
 const invoke=async(authUserId,ip)=>{const res=responseRecorder();let nextCount=0;await middleware({authUser:{authUserId},ip,method:"POST",path:"/write"},res,()=>{nextCount++;});return{status:res.statusCode,nextCount};};
 assert.deepEqual(await invoke("user-a","127.0.0.1"),{status:200,nextCount:1});
 assert.deepEqual(await invoke("user-b","127.0.0.1"),{status:200,nextCount:1});
 assert.deepEqual(await invoke("user-a","10.0.0.2"),{status:429,nextCount:0});
});

test("anonymous quotas use client IP rather than rotatable bearer tokens or cookies",async()=>{
 const middleware=rateLimit({queryable:createFakeRateLimitStore(),hashSecret:"unit-test-rate-limit-secret-32-characters",windowMs:60000,max:1,scope:"unit:anonymous"});
 const invoke=async(ip,token)=>{const res=responseRecorder();let nextCount=0;await middleware({ip,method:"GET",path:"/feed",headers:{authorization:`Bearer ${token}`,cookie:`loopit_session=${token}`}},res,()=>{nextCount++;});return{status:res.statusCode,nextCount};};
 assert.deepEqual(await invoke("127.0.0.1","session-one"),{status:200,nextCount:1});
 assert.deepEqual(await invoke("127.0.0.1","session-two"),{status:429,nextCount:0});
 assert.deepEqual(await invoke("10.0.0.2","session-three"),{status:200,nextCount:1});
});

test("rate-limit identities are HMAC-SHA256 digests, not raw identifiers",()=>{
 const digest=hashRateLimitIdentity("user:member-123","unit-test-rate-limit-secret-32-characters");
 assert.equal(Buffer.isBuffer(digest),true);assert.equal(digest.length,32);assert.notDeepEqual(digest,Buffer.from("user:member-123"));
});

test("rate limiting fails closed with 503 when PostgreSQL is unavailable",async()=>{
 const middleware=rateLimit({queryable:{async query(){throw new Error("database unavailable");}},hashSecret:"unit-test-rate-limit-secret-32-characters",windowMs:60000,max:1,scope:"unit:database-error"});
 const res=responseRecorder();let nextCount=0;await middleware({ip:"127.0.0.1",method:"GET",path:"/"},res,()=>{nextCount++;});
 assert.equal(res.statusCode,503);assert.equal(res.headers["Retry-After"],"5");assert.equal(res.body.code,"RATE_LIMIT_UNAVAILABLE");assert.equal(nextCount,0);
});

test("Stripe webhook signature rejects tampering and stale timestamps", () => {
  const secret = "whsec-local-test-secret";
  const payload = Buffer.from('{"id":"evt_local"}');
  const now = Date.now();
  const timestamp = Math.floor(now / 1000);
  const digest = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const header = `t=${timestamp},v1=${digest}`;

  assert.equal(verifyStripeSignature(payload, header, secret, now), true);
  assert.equal(verifyStripeSignature(payload, `t=${timestamp},v1=${"0".repeat(64)}`, secret, now), false);
  assert.equal(verifyStripeSignature(payload, `t=${timestamp - 301},v1=${digest}`, secret, now), false);
});


test("Express default proxy behavior ignores attacker-supplied forwarded IP headers", async () => {
  const app = express();
  app.get("/", (req, res) => res.json({ ip: req.ip, remoteAddress: req.socket.remoteAddress }));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`, {
      headers: { "X-Forwarded-For": "198.51.100.123" }
    });
    const body = await response.json();
    assert.equal(body.ip, body.remoteAddress);
    assert.notEqual(body.ip, "198.51.100.123");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
