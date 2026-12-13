// ══════════════════════════════════════════════════════════════════════════
//  ACTING — stockage des vidéos sur Backblaze B2 (API S3)
//  Le disque de l'hébergement gratuit est petit (512 Mo) et peut être réécrit
//  lors d'un déploiement : les fichiers vidéo vont donc dans le bucket B2.
//  Variables d'environnement attendues :
//    B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION
//    B2_PUBLIC_URL  (facultatif : adresse publique du bucket, si le bucket est Public)
// ══════════════════════════════════════════════════════════════════════════
"use strict";

const fs = require("fs");
const path = require("path");

let s3 = null;
let sdk = null;

// Ordre de lecture : variable du panel, puis .env.b2, puis .env.
// .env.b2 n'est pas suivi par git (ignoré par .env.*) : un `git reset` du panel
// ne l'efface pas, contrairement à .env qui fait partie du dépôt.
function readEnvFile(key) {
  if (process.env[key]) return process.env[key];
  const racine = path.join(__dirname, "..", "..");
  for (const fichier of [".env.b2", ".env"]) {
    try {
      const raw = fs.readFileSync(path.join(racine, fichier), "utf8");
      const m = raw.match(new RegExp("^" + key + "=(.*)$", "m"));
      if (m && m[1].trim()) return m[1].trim();
    } catch (e) { /* fichier absent → suivant */ }
  }
  return "";
}

function config() {
  return {
    keyId: readEnvFile("B2_KEY_ID"),
    appKey: readEnvFile("B2_APP_KEY"),
    bucket: readEnvFile("B2_BUCKET"),
    endpoint: readEnvFile("B2_ENDPOINT"),
    region: readEnvFile("B2_REGION") || "us-east-005",
    publicUrl: readEnvFile("B2_PUBLIC_URL").replace(/\/+$/, ""),
  };
}

function isConfigured() {
  const c = config();
  return !!(c.keyId && c.appKey && c.bucket && c.endpoint);
}

function client() {
  if (s3) return s3;
  const c = config();
  if (!isConfigured()) throw new Error("B2 non configuré (B2_KEY_ID / B2_APP_KEY / B2_BUCKET / B2_ENDPOINT)");
  if (!sdk) sdk = require("@aws-sdk/client-s3");
  s3 = new sdk.S3Client({
    region: c.region,
    endpoint: "https://" + c.endpoint,
    credentials: { accessKeyId: c.keyId, secretAccessKey: c.appKey },
    forcePathStyle: false,
  });
  return s3;
}

// Envoie un fichier local dans le bucket. Le corps est un flux : la vidéo
// n'est pas chargée en mémoire (le serveur n'a que 256 Mo de RAM).
async function uploadVideo(localPath, key, contentType) {
  const c = config();
  const { PutObjectCommand } = sdk || require("@aws-sdk/client-s3");
  sdk = sdk || require("@aws-sdk/client-s3");
  const size = fs.statSync(localPath).size;
  const res = await client().send(
    new PutObjectCommand({
      Bucket: c.bucket,
      Key: key,
      Body: fs.createReadStream(localPath),
      ContentLength: size,
      ContentType: contentType || "video/mp4",
      CacheControl: "public, max-age=31536000",
    }),
  );
  return { key, size, etag: res && res.ETag, url: publicUrlFor(key) };
}

function publicUrlFor(key) {
  const c = config();
  if (!c.publicUrl) return null;
  return c.publicUrl + "/" + encodeURIComponent(key).replace(/%2F/g, "/");
}

async function deleteVideo(key) {
  const c = config();
  const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
  await client().send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
  return true;
}

// Lit l'objet et renvoie { stream, contentType, contentLength, contentRange, acceptRanges }
// `range` permet au navigateur d'avancer dans la vidéo.
async function openVideo(key, range) {
  const c = config();
  const { GetObjectCommand } = require("@aws-sdk/client-s3");
  const params = { Bucket: c.bucket, Key: key };
  if (range) params.Range = range;
  const res = await client().send(new GetObjectCommand(params));
  return {
    stream: res.Body,
    contentType: res.ContentType || "video/mp4",
    contentLength: res.ContentLength,
    contentRange: res.ContentRange,
    acceptRanges: res.AcceptRanges || "bytes",
    etag: res.ETag,
  };
}

async function exists(key) {
  try {
    const c = config();
    const { HeadObjectCommand } = require("@aws-sdk/client-s3");
    await client().send(new HeadObjectCommand({ Bucket: c.bucket, Key: key }));
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = { isConfigured, config, uploadVideo, deleteVideo, openVideo, exists, publicUrlFor };
