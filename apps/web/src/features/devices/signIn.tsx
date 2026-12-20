import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import { ChevronLeft, CircleAlert, KeyRound, LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme, setTheme } from "../../lib/theme";
import { BlobFace } from "../../ui/Avatar";
import { ChittiMark } from "../../ui/Logo";
import "../../ui/theme.css";
import "../../ui/lab.css";
import "./devices.css";
import { ENROLLMENT_CODE_LENGTH, formatEnrollmentCode } from "@chitti/core/enrollment.logic";
import { forgetChatRecovery } from "../chat/drafts";
import { DeviceRequestError, deviceRequest } from "./request";

const route = new URL(location.href);
const scannedCode = formatEnrollmentCode(new URLSearchParams(route.hash.slice(1)).get("code") ?? "");
const wasRemoved = route.searchParams.get("removed") === "1";
if (wasRemoved || scannedCode) forgetChatRecovery();
route.searchParams.delete("removed");
if (route.hash || wasRemoved) history.replaceState(null, "", route.pathname + route.search);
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

const TEAM = [
  { color: "blue", blob: 0 },
  { color: "teal", blob: 1 },
  { color: "orange", blob: 2 },
  { color: "purple", blob: 1 },
  { color: "green", blob: 0 },
  { color: "pink", blob: 2 },
];

const CODE_REFUSED = "That code didn't work. It may have expired or been used. Get a new one in Settings → Devices.";

function guessDeviceName() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android phone";
  if (/Macintosh/.test(agent)) return "Mac";
  if (/Windows/.test(agent)) return "Windows PC";
  return "";
}

type View = "signIn" | "removed" | "enroll";

function SignIn() {
  const phone = matchMedia("(max-width: 700px)").matches;
  const thing = phone ? "phone" : "device";
  const [view, setView] = useState<View>(scannedCode ? "enroll" : wasRemoved ? "removed" : "signIn");
  const [code, setCode] = useState(scannedCode);
  const [name, setName] = useState(guessDeviceName);
  const [error, setError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [phase, setPhase] = useState<"idle" | "starting" | "prompt" | "checking">("idle");
  const busy = phase !== "idle";
  const active = useRef<AbortController | null>(null);
  const lookup = useRef<AbortController | null>(null);
  const checking = useRef(false);
  const [cancelled, setCancelled] = useState(false);
  const codeField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (scannedCode || wasRemoved) return;
    const request = new AbortController();
    lookup.current = request;
    fetch("/api/me", { signal: request.signal, cache: "no-store" })
      .then((response) => {
        if (response.status === 401 || response.status === 403) forgetChatRecovery();
        if (!request.signal.aborted && response.ok && !response.redirected) location.replace(destination);
      })
      .catch(() => {});
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (view !== "enroll") return;
    if (scannedCode) nameField.current?.focus();
    else codeField.current?.focus();
  }, [view]);

  useEffect(
    () => () => {
      const request = active.current;
      if (request && !checking.current) {
        request.abort();
        WebAuthnAbortService.cancelCeremony();
      }
    },
    [],
  );
  function cancel(timeout = false) {
    const request = active.current;
    if (!request || checking.current) return;
    active.current = null;
    request.abort();
    WebAuthnAbortService.cancelCeremony();
    setPhase("idle");
    setCancelled(!timeout);
    if (timeout) setError("The passkey request timed out. Start again when you’re ready.");
  }
  function open(next: View) {
    if (checking.current) return;
    lookup.current?.abort();
    cancel();
    setCancelled(false);
    setView(next);
    setError("");
    setCodeError("");
  }

  function verify(signal: AbortSignal) {
    signal.throwIfAborted();
    checking.current = true;
    setPhase("checking");
  }
  async function enroll(signal: AbortSignal): Promise<"saved" | "codeRefused"> {
    try {
      const { flow, options } = (await deviceRequest(
        "/api/device-auth/enroll/options",
        "POST",
        {
          code,
          name: name.trim(),
        },
        signal,
      )) as { flow: string; options: PublicKeyCredentialCreationOptionsJSON };
      signal.throwIfAborted();
      setPhase("prompt");
      const credential = await startRegistration({ optionsJSON: options });
      verify(signal);
      await deviceRequest("/api/device-auth/enroll/verify", "POST", { flow, credential });
      return "saved";
    } catch (err) {
      if (err instanceof DeviceRequestError && err.status === 401 && err.message.includes("code")) return "codeRefused";
      throw err;
    }
  }

  async function signIn(signal: AbortSignal) {
    const { flow, options } = (await deviceRequest("/api/device-auth/sign-in/options", "POST", undefined, signal)) as {
      flow: string;
      options: PublicKeyCredentialRequestOptionsJSON;
    };
    signal.throwIfAborted();
    setPhase("prompt");
    const credential = await startAuthentication({ optionsJSON: options });
    verify(signal);
    await deviceRequest("/api/device-auth/sign-in/verify", "POST", { flow, credential });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run();
  }

  async function run() {
    if (active.current) return;
    const enrolling = view === "enroll";
    if (enrolling && code.length !== ENROLLMENT_CODE_LENGTH) {
      setCodeError("Enter all 16 characters of the code.");
      codeField.current?.focus();
      return;
    }
    lookup.current?.abort();
    const request = new AbortController();
    active.current = request;
    checking.current = false;
    const timer = setTimeout(() => {
      if (active.current === request) cancel(true);
    }, 120_000);
    setCancelled(false);
    setPhase("starting");
    setError("");
    setCodeError("");
    try {
      if (enrolling && (await enroll(request.signal)) === "codeRefused") {
        request.signal.throwIfAborted();
        setCodeError(CODE_REFUSED);
        codeField.current?.focus();
        return;
      }
      if (!enrolling) await signIn(request.signal);
      if (!request.signal.aborted) location.replace(destination);
    } catch (err) {
      if (request.signal.aborted) return;
      if (err instanceof Error && (err.name === "NotAllowedError" || err.name === "WebAuthnError")) {
        setError(
          enrolling
            ? "The passkey wasn't saved. Try again when you're ready."
            : `No passkey was used. Try again, or add this ${thing} if it's new.`,
        );
      } else if (err instanceof DeviceRequestError && err.status === 401 && !enrolling) {
        setError(`Chitti didn't accept that passkey. If this ${thing} was removed, add it again with a new code.`);
      } else if (err instanceof DeviceRequestError) {
        setError(err.message);
      } else {
        setError("Couldn't reach Chitti. Check your connection and try again.");
      }
    } finally {
      clearTimeout(timer);
      if (active.current === request) {
        active.current = null;
        checking.current = false;
        setPhase("idle");
      }
    }
  }

  const addLabel = `Add this ${thing}`;
  const faces = busy ? "work" : "done";
  return (
    <main className="cx signin" data-view={view}>
      <header className="si-top">
        {view === "enroll" ? (
          <button
            type="button"
            className="fab"
            aria-label="Back to sign in"
            disabled={phase === "checking"}
            onClick={() => open("signIn")}
          >
            <ChevronLeft className="i" />
          </button>
        ) : (
          <span className="si-brand">
            <ChittiMark size={28} />
            Chitti
          </span>
        )}
      </header>
      <form className="si-body" onSubmit={submit} autoComplete="off" noValidate>
        {view === "enroll" ? null : (
          <div className="si-team" aria-hidden="true">
            {TEAM.map((face, index) => (
              <BlobFace
                key={face.color}
                blob={face.blob}
                color={face.color}
                status={faces}
                size={phone ? 64 : 56}
                delay={-index * 0.7}
              />
            ))}
          </div>
        )}
        <div className="si-copy">
          <h1>
            {view === "enroll" ? addLabel : view === "removed" ? `This ${thing} was removed` : "Sign in to Chitti"}
          </h1>
          <p>
            {view === "enroll"
              ? "Enter the code shown on a device that's already signed in."
              : view === "removed"
                ? `It was removed in Settings → Devices, so it's signed out. To use Chitti here again, add it with a new code.`
                : `Use the passkey saved on this ${thing}.`}
          </p>
        </div>
        {view === "enroll" ? (
          <div className="si-fields">
            <div className="fl">
              <label htmlFor="enroll-code">Code</label>
              <input
                id="enroll-code"
                ref={codeField}
                className="si-input code"
                value={code}
                onChange={(event) => {
                  setCode(formatEnrollmentCode(event.target.value));
                  setCodeError("");
                }}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                maxLength={ENROLLMENT_CODE_LENGTH + 4}
                aria-invalid={codeError ? true : undefined}
                aria-describedby="code-hint"
                disabled={busy}
              />
              {codeError ? (
                <em id="code-hint" className="bad" role="alert">
                  {codeError}
                </em>
              ) : (
                <em id="code-hint">
                  {scannedCode && code === scannedCode
                    ? "Filled in from the QR code."
                    : "Open Settings → Devices → Add a device on a signed-in device."}
                </em>
              )}
            </div>
            <div className="fl">
              <label htmlFor="enroll-name">Device name</label>
              <input
                id="enroll-name"
                ref={nameField}
                className="si-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={phone ? "My phone" : "My laptop"}
                autoCapitalize="words"
                enterKeyHint="go"
                required
                maxLength={60}
                aria-describedby="name-hint"
                disabled={busy}
              />
              <em id="name-hint">You'll see this name in Settings → Devices.</em>
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="si-error" role="alert">
            <CircleAlert className="i s" />
            {error}
          </p>
        ) : null}
        {cancelled ? (
          <p role="status" className="si-note">
            Passkey request cancelled. You can try again here.
          </p>
        ) : null}
        <div className="si-acts">
          {view === "removed" ? (
            <button type="button" className="btn pri" disabled={busy} onClick={() => open("enroll")}>
              {addLabel}
            </button>
          ) : (
            <button
              type="submit"
              className="btn pri"
              disabled={busy || (view === "enroll" && !name.trim())}
              aria-busy={busy}
            >
              {busy ? <LoaderCircle className="i spin" /> : view === "enroll" ? null : <KeyRound className="i" />}
              {phase === "checking"
                ? "Checking your passkey…"
                : busy
                  ? "Waiting for your passkey…"
                  : view === "enroll"
                    ? "Create a passkey"
                    : "Sign in with a passkey"}
            </button>
          )}
          {busy ? (
            <>
              <p className="si-note" role="status">
                {phase === "starting"
                  ? "Getting a request from Chitti…"
                  : phase === "checking"
                    ? "Waiting for Chitti to confirm."
                    : `Follow the prompt on your ${thing}.`}
              </p>
              {phase === "checking" ? null : (
                <button type="button" className="btn ghost" onClick={() => cancel()}>
                  Cancel request
                </button>
              )}
            </>
          ) : view === "enroll" ? (
            <p className="si-note">{`Your ${thing} saves a passkey for Chitti. Next time, it's one tap.`}</p>
          ) : (
            <button
              type="button"
              className="btn ghost"
              onClick={() => (view === "removed" ? void run() : open("enroll"))}
            >
              {view === "removed" ? "Sign in with a passkey" : addLabel}
            </button>
          )}
        </div>
      </form>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<SignIn />);
