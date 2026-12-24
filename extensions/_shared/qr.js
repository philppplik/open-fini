// The QR encoder of the app (invite links use it too), for extensions.
import { encodeQR } from "../../app/src/collab/qr.js";

export const qr = (text, ecl) => encodeQR(text, { ecl, maxVersion: 20 });
