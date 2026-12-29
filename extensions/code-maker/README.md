# QR & Barcode Maker

QR codes that open a link, join a Wi-Fi network, save a contact or fill in a SEPA payment, and barcodes for products (EAN-13,
UPC-A, EAN-8), shipping boxes (ITF-14) and anything else (Code 128). Sizes are millimeters.

**Who needs it:** shops, restaurants, event teams, packaging and label designers. **Why not built in:** the assistant could already
draw a simple QR code or Code 128, but there was no panel, no product barcodes and no check for print.

## What it checks

- Is one bar or square wide enough to print and scan?
- Is the code darker than its background, and different enough?
- Is there a free edge around it?
- Is the number right? A missing check digit is added, a wrong one is explained. An IBAN is checked too.

The checks follow the published sizes of ISO/IEC 18004 (QR), GS1 (EAN, UPC, ITF-14) and ISO/IEC 15417 (Code 128). They cannot replace a
test: scan a printed sample before you print thousands. *Limits:* QR codes up to version 20 (at most 666 bytes at the normal
correction level). Codes are not registered anywhere: get product numbers from GS1.

## Use it

Install it in *Studio ▸ Extensions…*, then open the panel *QR & Barcode Maker*. The assistant has the same options as the panel; every use asks first. On the command line: `ofini extension run code-maker kind=wifi network=Cafe password=secret -o wifi.svg`.

**Permissions:** `document.write` (insert the drawing), `vibe` (the assistant can use it). No network.

## Code layout

`src/lib.js` holds the options and the drawing (`TOOLS`, see `extensions/_shared/tools.js`), `src/panel.js` the panel. Tests: `tests/extensions-bundled/makers.test.js`.
