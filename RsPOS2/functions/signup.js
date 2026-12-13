// signup.js — self sign-up: a shop owner creates their own RsPOS company
// with a free trial, without the superadmin.
//
// The browser first creates the owner's Firebase Auth account (email +
// password), then calls createMyCompany. Everything that makes someone an
// owner (company doc, members/{uid} with role owner, the username pointer,
// the first branch) is written here with admin rights, because the
// Firestore rules rightly don't let a signed-in stranger create companies.
"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const crypto = require("crypto");

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{1,28})[a-z0-9]$/;
const TRIAL_DAYS = 14;
const TERMS_VERSION = "2026-09";
const CURRENCIES = ["MYR", "SGD", "USD", "IDR"];
const BUSINESS_TYPES = ["grocery", "minimarket", "pasaraya", "wholesale", "pharmacy", "hardware", "fashion", "other"];

const clean = (v, max = 120) => String(v ?? "").trim().slice(0, max);

exports.createMyCompany = onCall(async (request) => {
  const uid = request.auth?.uid;
  const email = request.auth?.token?.email;
  if (!uid || !email) throw new HttpsError("unauthenticated", "Create your login first.");
  const d = request.data || {};
  const companyName = clean(d.companyName);
  const ownerName = clean(d.ownerName);
  const phone = clean(d.phone, 30);
  const username = clean(d.username, 30).toLowerCase();
  const currency = CURRENCIES.includes(d.currency) ? d.currency : "MYR";
  const businessType = BUSINESS_TYPES.includes(d.businessType) ? d.businessType : "other";
  if (d.acceptTerms !== true) throw new HttpsError("failed-precondition", "Please accept the Terms of Service and Privacy Notice.");
  if (companyName.length < 2) throw new HttpsError("invalid-argument", "Enter your shop or company name.");
  if (ownerName.length < 2) throw new HttpsError("invalid-argument", "Enter your name.");
  if (!/^\+?[0-9 -]{8,20}$/.test(phone)) throw new HttpsError("invalid-argument", "Enter a valid phone number.");
  if (!USERNAME_RE.test(username)) throw new HttpsError("invalid-argument", "Username must be 3-30 characters: lowercase letters, numbers, dots, dashes or underscores.");

  const db = getFirestore();
  // One company per sign-up account (more shops = more branches, or ask us).
  const already = await db.collectionGroup("members").where("uid", "==", uid).limit(1).get();
  if (!already.empty) throw new HttpsError("already-exists", "This login already belongs to a company. Sign in instead.");

  const { companyId } = await createCompanyDocs(db, {
    uid, email, username, companyName, ownerName, phone, currency, businessType,
    subscription: { status: "trial", plan: "trial", trialEndsAt: Timestamp.fromMillis(Date.now() + TRIAL_DAYS * 86400000), startedAt: Timestamp.now() },
    legal: { termsVersion: TERMS_VERSION, acceptedAt: FieldValue.serverTimestamp(), acceptedBy: uid, marketingConsent: d.marketingConsent === true },
    createdVia: "signup",
  });
  return { companyId, username, trialDays: TRIAL_DAYS };
});

/**
 * The company, the owner's membership and username, and the main branch, in
 * one transaction. Used by self sign-up (above) and by the STSB platform when
 * a company buys RsPOS with its plan (payments.js, platform "create").
 * Throws already-exists if the username is taken.
 */
async function createCompanyDocs(db, { uid, email, username, companyName, ownerName, phone, currency, businessType = "other", subscription, legal, createdVia, extra = {} }) {
  const companyId = crypto.randomUUID();
  const branchId = crypto.randomUUID();
  await db.runTransaction(async (tx) => {
    const unameRef = db.doc(`usernames/${username}`);
    if ((await tx.get(unameRef)).exists) throw new HttpsError("already-exists", "That username is taken — try another.");
    const stamp = { createdAt: FieldValue.serverTimestamp(), createdBy: uid };
    tx.set(db.doc(`companies/${companyId}`), {
      name: companyName, currency, salesTaxRate: 0, serviceTaxRate: 0, address: "", phone, logoUrl: null,
      businessType, einvoice: { enabled: false }, setupDone: false,
      subscription, ...(legal ? { legal } : {}), createdVia, ...extra, ...stamp,
    });
    tx.set(unameRef, { email, uid, companyId, ...stamp });
    tx.set(db.doc(`companies/${companyId}/members/${uid}`), {
      uid, role: "owner", active: true, name: ownerName, email, username, phone,
      branchId, branchName: `${companyName} - Main Branch`, permissionOverrides: {}, ...stamp,
    });
    tx.set(db.doc(`companies/${companyId}/branches/${branchId}`), {
      name: `${companyName} - Main Branch`, address: "", phone, isActive: true, companyId, ...stamp,
    });
  });
  return { companyId, branchId };
}

exports.createCompanyDocs = createCompanyDocs;
exports.USERNAME_RE = USERNAME_RE;
exports.CURRENCIES = CURRENCIES;
