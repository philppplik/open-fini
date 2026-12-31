// "Trust this certificate?" for the built-in FTP/FTPS and SMTP clients (trust on first use). Lazy. Not connecting is the
// answer that needs no thought: Enter does not trust, and closing the window means no.
import { confirmDialog } from "./dialogs.js";
import { t, N_ } from "../i18n/index.js";

/** Asks whether to trust a server certificate the system does not know (or that changed). Resolves true/false. */
export function confirmCertificate({ host, fingerprint, changed, why = "" }) {
  const details = [/ name/.test(why) && t("The certificate was made for another server name."), / expired/.test(why) && t("The certificate has expired.")].filter(Boolean).map((x) => `\n\n${x}`).join("");
  const message = changed
    ? t("The certificate of {host} is different from the one you trusted before. This happens when the server got a new certificate, but it can also mean someone is intercepting the connection. Only continue if the server's administrator confirms this fingerprint (SHA-256):\n\n{fingerprint}", { host, fingerprint })
    : t("{host} cannot prove that it is the right server: this computer does not know its certificate. That is normal for a server with a self-made certificate. It is also what you see when someone sits between you and the server, and your password would then go to them.{details}\n\nOnly continue if your hosting provider or administrator shows you the same fingerprint (SHA-256):\n\n{fingerprint}", { host, fingerprint, details });
  return confirmDialog({ title: changed ? N_("Certificate changed") : N_("Trust this certificate?"), message, cancel: N_("Do not connect"), ok: changed ? N_("Trust the new certificate") : N_("Trust"), danger: true });
}
