'use strict';

const cloud = require('wx-server-sdk');
const crypto = require('crypto');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

const REQUIRED_COLLECTIONS = [
  'families',
  'children',
  'subjects',
  'mistakes',
  'ai_reports',
  'daily_progress'
];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateFamilyCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

function generateFamilyId() {
  return `fam_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeFamilyCode(raw) {
  return String(raw || '').trim();
}

function isAlreadyExistsError(err) {
  const code = String((err && (err.errCode || err.code)) || '');
  const msg = String((err && (err.errMsg || err.message)) || '').toLowerCase();
  return (
    code === '-501001' ||
    msg.includes('already exist') ||
    msg.includes('table exist') ||
    msg.includes('collection exist')
  );
}

function isCollectionNotFoundError(err) {
  const code = String((err && (err.errCode || err.code)) || '');
  const msg = String((err && (err.errMsg || err.message)) || '').toLowerCase();
  return (
    code === '-502005' ||
    msg.includes('collection not exists') ||
    msg.includes('table not exist') ||
    msg.includes('not found')
  );
}

/**
 * Ensure a CloudBase collection exists.
 * Attempts db.createCollection(name) first, then falls back to probing the collection.
 */
async function ensureCollection(name) {
  if (typeof db.createCollection === 'function') {
    try {
      await db.createCollection(name);
      return { name, status: 'created' };
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        return { name, status: 'exists' };
      }
      // Fall through to probe in case createCollection is not permitted in current env
    }
  }

  try {
    await db.collection(name).limit(1).get();
    return { name, status: 'exists' };
  } catch (err) {
    if (isCollectionNotFoundError(err)) {
      return {
        name,
        status: 'missing',
        error: '集合尚未创建，请在微信云开发控制台手动创建'
      };
    }
    return {
      name,
      status: 'error',
      error: (err && (err.errMsg || err.message)) || '集合检查失败'
    };
  }
}

async function ensureAllCollections() {
  const results = await Promise.all(REQUIRED_COLLECTIONS.map((name) => ensureCollection(name)));
  const collections = {};
  const missingCollections = [];
  for (const item of results) {
    collections[item.name] = item.status;
    if (item.status === 'missing' || item.status === 'error') {
      missingCollections.push(item.name);
    }
  }
  return { collections, missingCollections };
}

/**
 * Verify or create a family_code record so multiple family phones share one family_id.
 */
async function resolveOrCreateFamily({ familyCode, openid }) {
  const familiesCol = db.collection('families');
  const now = new Date().toISOString();
  const normalizedCode = normalizeFamilyCode(familyCode);

  if (normalizedCode) {
    const existing = await familiesCol
      .where({ family_code: normalizedCode })
      .limit(1)
      .get();

    if (existing.data && existing.data.length > 0) {
      const doc = existing.data[0];
      const members = Array.isArray(doc.member_openids) ? doc.member_openids : [];
      if (openid && !members.includes(openid)) {
        try {
          await familiesCol.doc(doc._id).update({
            data: {
              member_openids: _.addToSet(openid),
              updated_at: now
            }
          });
        } catch (_) {
          // Non-fatal: still return the existing family record
        }
      }
      return {
        existed: true,
        family_id: doc.family_id || doc._id,
        family_code: doc.family_code,
        record_id: doc._id
      };
    }

    const familyId = generateFamilyId();
    const record = {
      family_id: familyId,
      family_code: normalizedCode,
      owner_openid: openid || '',
      member_openids: openid ? [openid] : [],
      ai_config: null,
      created_at: now,
      updated_at: now
    };
    const added = await familiesCol.add({ data: record });
    return {
      existed: false,
      family_id: familyId,
      family_code: normalizedCode,
      record_id: added._id
    };
  }

  // No familyCode passed: try to find an existing family bound to current openid
  if (openid) {
    const byMember = await familiesCol
      .where({ member_openids: openid })
      .limit(1)
      .get();
    if (byMember.data && byMember.data.length > 0) {
      const doc = byMember.data[0];
      return {
        existed: true,
        family_id: doc.family_id || doc._id,
        family_code: doc.family_code,
        record_id: doc._id
      };
    }
  }

  // Create a brand new family with a unique generated family_code
  let newCode = generateFamilyCode(6);
  for (let attempt = 0; attempt < 5; attempt++) {
    const dup = await familiesCol.where({ family_code: newCode }).limit(1).get();
    if (!dup.data || dup.data.length === 0) break;
    newCode = generateFamilyCode(6);
  }

  const familyId = generateFamilyId();
  const record = {
    family_id: familyId,
    family_code: newCode,
    owner_openid: openid || '',
    member_openids: openid ? [openid] : [],
    ai_config: null,
    created_at: now,
    updated_at: now
  };
  const added = await familiesCol.add({ data: record });
  return {
    existed: false,
    family_id: familyId,
    family_code: newCode,
    record_id: added._id
  };
}

exports.main = async (event) => {
  try {
    const params = event && typeof event === 'object' ? event : {};
    const wxContext = cloud.getWXContext ? cloud.getWXContext() : {};
    const openid = wxContext.OPENID || '';

    const { collections, missingCollections } = await ensureAllCollections();

    if (collections.families === 'missing' || collections.families === 'error') {
      return {
        ok: false,
        ready: false,
        openid,
        collections,
        missingCollections,
        error: `CloudBase 集合尚未就绪（缺少：${missingCollections.join(', ')}），请在云开发控制台创建后再试`
      };
    }

    const familyCode = params.familyCode || params.family_code || '';
    const family = await resolveOrCreateFamily({ familyCode, openid });

    return {
      ok: true,
      ready: missingCollections.length === 0,
      openid,
      collections,
      missingCollections,
      family
    };
  } catch (err) {
    return {
      ok: false,
      ready: false,
      error: `familyInit 执行失败：${err && (err.errMsg || err.message) ? (err.errMsg || err.message) : '未知错误'}`
    };
  }
};
