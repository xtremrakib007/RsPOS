# South Asia Market Readiness

RsPOS2 now has a market configuration foundation for Malaysia, Bangladesh, India, Pakistan and Nepal.

## Supported market profiles

| Country | Currency | Locale | Tax mode | Default tax profile | QR capability labels |
|---|---|---|---|---|---|
| Malaysia | MYR | en-MY | SST | Sales/service tax configurable | DuitNow QR |
| Bangladesh | BDT | en-BD | VAT | VAT 15% default | Bangla QR, bKash, Nagad, Rocket |
| India | INR | en-IN | GST | CGST/SGST/IGST fields configurable | UPI QR |
| Pakistan | PKR | en-PK | Sales tax | Sales tax configurable | Raast QR |
| Nepal | NPR | en-NP | VAT | VAT 13% default | Fonepay QR, NepalPay QR |

The Bangladesh default VAT profile is based on NBR's published standard VAT rate; Nepal's profile is based on the VAT Act published by the Inland Revenue Department. Rates can change, so merchant settings remain editable. See official sources before enabling a production tax configuration.

## What is implemented
- Company market/country selection.
- Automatic default currency and locale from country.
- Localized money/date formatting through Intl.NumberFormat and locale-aware dates.
- South Asian receipt language choices: Bengali, Hindi, Urdu and Nepali, alongside existing English/Malay/Chinese.
- Country-specific product tax-category labels.
- Country-aware default tax resolution.
- Tax settings for Malaysia SST, Bangladesh/Nepal VAT, Pakistan sales tax and India GST fields.
- Session now carries country, locale and tax mode.
- Payment configuration remains provider-neutral so each SaaS merchant can later connect its own local payment account.

## Important production gaps

This change makes the product market-ready at the application/configuration level, not a declaration of tax compliance for every jurisdiction.

Before production in each country, implement and verify:

### Bangladesh
- NBR-compliant VAT invoice/record format and any applicable e-services integration.
- Merchant's actual BIN/VAT registration data.
- Local payment-provider merchant onboarding and Bangla QR settlement.
- Any sector-specific supplementary duty or reduced/exempt treatment.

### India
- GSTIN and legal business profile.
- Place-of-supply/state logic.
- CGST + SGST for intra-state sales and IGST for inter-state sales.
- HSN/SAC per applicable item/service.
- GST invoice/credit-note/debit-note rules and any applicable e-invoicing/e-way-bill requirements.
- UPI/payment-provider merchant onboarding.

### Pakistan
- NTN/STRN and province/federal tax configuration as applicable.
- FBR POS integration requirements for businesses that fall under the applicable POS regime.
- Sales-tax invoice fields and QR/fiscal requirements where applicable.
- Raast/payment-provider merchant onboarding.

### Nepal
- PAN/VAT profile.
- VAT invoice requirements and applicable IRD integration/record rules.
- Local payment-provider onboarding such as Fonepay/NepalPay where offered.

## Payment architecture for SaaS

RsPOS should use one provider integration per payment provider and a merchant connection/sub-merchant reference per SaaS tenant:

tenant -> paymentAccountId -> provider

Never store a merchant's bank password or online-banking credentials. Never route all SaaS merchants' customer money through RsPOS's own bank account merely because RsPOS is the software platform.

## Next engineering phase
1. Add a generic payment-provider connection model (paymentAccounts) with tenant/branch scope.
2. Add provider adapters instead of country-specific payment code in the POS UI.
3. Add dynamic QR + card capability flags per connected merchant.
4. Add India GST place-of-supply calculation.
5. Add jurisdiction-specific invoice templates and compliance connectors.
6. Add merchant-level tax registration fields and validation.
7. Add automated compliance tests per market.

This keeps the existing Firebase architecture and avoids a country-specific fork of RsPOS2.