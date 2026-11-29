import { webcrypto } from "node:crypto";

const pair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
if (!jwk.x || !jwk.y || !jwk.d) {
  throw new Error("Unable to export VAPID key material");
}
const decode = (value) => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const publicKey = Buffer.concat([Buffer.from([4]), decode(jwk.x), decode(jwk.y)]).toString("base64url");
const privateKey = jwk.d;

console.log("Create these three Worker secrets in Cloudflare. Keep the private key secret.");
console.log("VAPID_SUBJECT=mailto:YOUR-ADMIN-EMAIL");
console.log("VAPID_PUBLIC_KEY=" + publicKey);
console.log("VAPID_PRIVATE_KEY=" + privateKey);
