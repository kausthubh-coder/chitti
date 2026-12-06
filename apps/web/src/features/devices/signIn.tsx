import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { type FormEvent, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme, setTheme } from "../../lib/theme";
import "../../ui/theme.css";
import "../../ui/lab.css";
import { deviceRequest } from "./request";

const route = new URL(location.href);
const scannedCode = new URLSearchParams(route.hash.slice(1)).get("code") ?? "";
if (route.hash) history.replaceState(null, "", route.pathname + route.search);
if (!localStorage.getItem("chitti-theme")) setTheme("system");
else applyTheme();

const requested = route.searchParams.get("next") ?? "/";
let destination = route.origin;
if (requested.startsWith("/")) {
  try {
    const next = new URL(requested, route.origin);
    if (next.origin === route.origin && next.pathname !== route.pathname) destination = next.href;
  } catch {}
}

function SignIn() {
  const [enrolling, setEnrolling] = useState(!!scannedCode);
  const [code, setCode] = useState(scannedCode);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (scannedCode) return;
    const request = new AbortController();
    fetch("/api/me", { signal: request.signal, cache: "no-store" })
      .then((response) => {
        if (response.ok && !response.redirected) location.replace(destination);
      })
      .catch(() => {});
    return () => request.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (enrolling) {
        const { flow, options } = (await deviceRequest("/api/device-auth/enroll/options", "POST", { code, name })) as {
          flow: string;
          options: PublicKeyCredentialCreationOptionsJSON;
        };
        const credential = await startRegistration({ optionsJSON: options });
        await deviceRequest("/api/device-auth/enroll/verify", "POST", { flow, credential });
      } else {
        const { flow, options } = (await deviceRequest("/api/device-auth/sign-in/options", "POST")) as {
          flow: string;
          options: PublicKeyCredentialRequestOptionsJSON;
        };
        const credential = await startAuthentication({ optionsJSON: options });
        await deviceRequest("/api/device-auth/sign-in/verify", "POST", { flow, credential });
      }
      location.replace(destination);
    } catch (err) {
      if (err instanceof Error && (err.name === "NotAllowedError" || err.name === "WebAuthnError")) {
        setError(
          enrolling
            ? "The passkey wasn't created. Try again."
            : "Couldn't use a passkey. Try again or add this device.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Chitti couldn't sign you in. Try again.");
      }
      setBusy(false);
    }
  }

  const phone = matchMedia("(max-width: 700px)").matches;
  const addLabel = phone ? "Add this phone" : "Add this device";

  return (
    <main className="cx">
      <section className="page">
        <div className="ph1">
          <h2>{enrolling ? addLabel : "Sign in to Chitti"}</h2>
        </div>
        <p>
          {enrolling
            ? "Enter the code shown on a device that's already signed in."
            : "Use the passkey you saved for Chitti."}
        </p>
        <form className="panel pad" onSubmit={submit} autoComplete="off">
          {enrolling ? (
            <>
              <p>
                <label>
                  Code
                  <input
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    autoCapitalize="characters"
                    spellCheck={false}
                    required
                    maxLength={64}
                  />
                </label>
              </p>
              <p>
                <label>
                  Device name
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={phone ? "My phone" : "My laptop"}
                    required
                    maxLength={60}
                  />
                </label>
              </p>
            </>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="btn pri" disabled={busy}>
            {busy ? "Waiting for your passkey…" : enrolling ? "Create a passkey" : "Use a passkey"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setEnrolling(!enrolling);
              setError("");
            }}
          >
            {enrolling ? "Sign in with a passkey" : addLabel}
          </button>
        </form>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<SignIn />);
