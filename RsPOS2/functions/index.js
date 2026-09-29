// index.js — Cloud Functions entry point: the e-Invoice callables and
// the QZ Tray signer; inventory dashboard aggregates are maintained by
// inventorySummary.js so the browser never scans the full product catalog.
"use strict";

const { initializeApp } = require("firebase-admin/app");
initializeApp();

const einvoice = require("./einvoice");
const qz = require("./qzSign");
const signup = require("./signup");
const inventorySummary = require("./inventorySummary");

exports.saveEinvoiceCredentials = einvoice.saveEinvoiceCredentials;
exports.submitEInvoice = einvoice.submitEInvoice;
exports.einvoiceRequest = einvoice.einvoiceRequest;
exports.consolidateEInvoices = einvoice.consolidateEInvoices;
exports.checkEInvoiceStatus = einvoice.checkEInvoiceStatus;
exports.submitRefundNote = einvoice.submitRefundNote;
exports.checkRefundNote = einvoice.checkRefundNote;
exports.qzSign = qz.qzSign;
exports.createMyCompany = signup.createMyCompany;
exports.syncProductInventorySummary = inventorySummary.syncProductInventorySummary;
exports.syncBranchInventorySummary = inventorySummary.syncBranchInventorySummary;
exports.rebuildInventorySummary = inventorySummary.rebuildInventorySummary;
