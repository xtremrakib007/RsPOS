// index.js — Cloud Functions entry point. Currently just the e-Invoice
// pair; if this project grows more server-side pieces (e.g. a scheduled
// job polling MyInvois for async validation results instead of relying
// on the synchronous submission response), add them as their own file
// and re-export here, same pattern as einvoice.js.
"use strict";

const { initializeApp } = require("firebase-admin/app");
initializeApp();

const einvoice = require("./einvoice");
const qz = require("./qzSign");

exports.saveEinvoiceCredentials = einvoice.saveEinvoiceCredentials;
exports.submitEInvoice = einvoice.submitEInvoice;
exports.qzSign = qz.qzSign;
