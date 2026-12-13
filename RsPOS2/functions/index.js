// index.js — Cloud Functions entry point: the e-Invoice callables and
// the QZ Tray signer; if this project grows more server-side pieces (e.g. a scheduled
// job polling MyInvois for async validation results instead of relying
// on the synchronous submission response), add them as their own file
// and re-export here, same pattern as einvoice.js.
"use strict";

const { initializeApp } = require("firebase-admin/app");
initializeApp();

const einvoice = require("./einvoice");
const qz = require("./qzSign");
const signup = require("./signup");
const erpLink = require("./erpLink");
const payments = require("./paymentsFns");
const sso = require("./sso");

exports.saveEinvoiceCredentials = einvoice.saveEinvoiceCredentials;
exports.submitEInvoice = einvoice.submitEInvoice;
exports.einvoiceRequest = einvoice.einvoiceRequest;
exports.consolidateEInvoices = einvoice.consolidateEInvoices;
exports.checkEInvoiceStatus = einvoice.checkEInvoiceStatus;
exports.submitRefundNote = einvoice.submitRefundNote;
exports.checkRefundNote = einvoice.checkRefundNote;
exports.qzSign = qz.qzSign;
exports.createMyCompany = signup.createMyCompany;
exports.erpLinkMovement = erpLink.erpLinkMovement;
exports.startPayment = payments.startPayment;
exports.payApi = payments.payApi;
exports.billingDaily = payments.billingDaily;
exports.redeemSsoTicket = sso.redeemSsoTicket;
