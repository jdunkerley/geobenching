import { Form, Link, useActionData, useNavigation } from "react-router";
import {
  ANONYMOUS,
  type SendResult,
  senderKeyFor,
  sendMessage,
} from "~/.server/contact";
import { bindings, currentUser, requireSameOrigin } from "~/.server/guard";
import { readFormCapped } from "~/.server/http";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { CONTACT_LIMITS as LIMITS } from "~/lib/contact";
import { useUser } from "~/lib/session";
import type { Route } from "./+types/contact";

export function meta() {
  return [{ title: "Contact · GeoBenching" }];
}

const FEEDBACK: Record<Exclude<SendResult, "sent">, string> = {
  invalid_topic: "Choose what your message is about.",
  invalid_reply_to:
    "Enter a plain email address we can reply to, like name@example.com.",
  invalid_message: `Write a message of up to ${LIMITS.message} characters.`,
  busy: "The form is receiving an unusual number of messages from people who are not signed in. If you have an account, sign in and send it again. Otherwise please try again later. If you still cannot reach us, you can complain to the Information Commissioner's Office at ico.org.uk.",
};
/** A signed-in sender's own daily limit, which other people cannot use up. */
const ACCOUNT_BUSY =
  "You have sent several messages today. Please wait for our reply, or try again tomorrow.";

/** The form is a few kilobytes at most; refuse anything far larger before reading it. */
const MAX_FORM_BYTES = 32_000;
/** A field people never see. Its name means nothing, so password managers and autofill leave it alone. */
const TRAP_FIELD = "contact_ref_x7";

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const env = bindings();
  // Each sender (by account, or by IP address when signed out; the IP is never stored) gets a few attempts a minute,
  // checked before the body is read.
  // This slows a script down; the daily caps in sendMessage are what keep signed-in senders reachable.
  // Signed-in senders are limited by Google account (its subject key, which survives deleting and recreating the
  // account), so people sharing a mobile or office address do not block each other.
  const userId = currentUser(context)?.id ?? null;
  const senderKey = await senderKeyFor(env.DB, userId);
  const sender =
    senderKey === ANONYMOUS
      ? `ip:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`
      : `account:${senderKey}`;
  if (!(await env.CONTACT_LIMITER.limit({ key: sender })).success) {
    return {
      ok: false as const,
      error:
        "Too many attempts just now. Your message has not been sent. Please wait a minute and try again.",
    };
  }
  const form = await readFormCapped(request, MAX_FORM_BYTES);
  if (form instanceof Response) {
    return {
      ok: false as const,
      error: "Your message could not be read. Please try again.",
    };
  }
  // A bot that fills in the trap field is told the message was sent, and nothing is stored.
  if (form.get(TRAP_FIELD)) return { ok: true as const };
  const result = await sendMessage(env.DB, {
    topic: form.get("topic"),
    replyTo: form.get("replyTo"),
    message: form.get("message"),
    userId,
    senderKey,
  });
  if (result === "sent") return { ok: true as const };
  return {
    ok: false as const,
    error:
      result === "busy" && senderKey !== ANONYMOUS
        ? ACCOUNT_BUSY
        : FEEDBACK[result],
  };
}

const TOPIC_LABELS = [
  ["privacy", "A request about my data (access, correction, deletion)"],
  ["complaint", "A complaint, including about how we handle data"],
  ["other", "Something else"],
] as const;

export default function Contact() {
  const result = useActionData<typeof action>();
  const sending = useNavigation().state === "submitting";
  const user = useUser();

  return (
    <div className="min-h-dvh">
      <AppHeader title="Contact" />
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6 text-sm leading-relaxed">
        {result?.ok ? (
          <div className="flex flex-col gap-3" role="status">
            <p className="font-medium text-base">
              Thank you, your message has been sent.
            </p>
            <p className="text-muted-foreground">
              Only our moderators can read it. We will reply by email, within
              one month, and acknowledge a complaint about how we handle data
              within 30 days.
            </p>
            <p>
              <Link
                to="/"
                className="font-medium text-primary underline underline-offset-2"
              >
                Back to the map
              </Link>
            </p>
          </div>
        ) : (
          <>
            <p className="text-muted-foreground">
              Use this form for privacy requests, complaints or anything else.
              Only our moderators can read what you send. We reply by email
              within one month, and acknowledge a complaint about how we handle
              data within 30 days. See the{" "}
              <Link
                to="/privacy"
                className="font-medium text-primary underline underline-offset-2"
              >
                privacy policy
              </Link>{" "}
              for how we handle messages.
            </p>
            <Form method="post" className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-3 font-medium">What is it about?</legend>
                <RadioGroup name="topic" defaultValue="privacy">
                  {TOPIC_LABELS.map(([value, label]) => (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the Radio inside is the control
                    <label key={value} className="flex items-start gap-2">
                      <Radio value={value} className="mt-0.5" />
                      {label}
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>
              <Field>
                <FieldLabel>Your email address</FieldLabel>
                <Input
                  name="replyTo"
                  type="email"
                  autoComplete="email"
                  maxLength={LIMITS.replyTo}
                  required
                />
                <FieldDescription>Used only to reply to you.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>Message</FieldLabel>
                <Textarea
                  name="message"
                  rows={6}
                  maxLength={LIMITS.message}
                  required
                />
                <FieldDescription>
                  {user
                    ? "You are signed in, so this message is linked to your account. "
                    : "If it is about your account, sign in first so we can link your message to it. "}
                  We will never ask for your password.
                </FieldDescription>
              </Field>
              <div
                aria-hidden="true"
                className="absolute -left-[9999px] h-px w-px overflow-hidden"
              >
                <label>
                  Leave this empty
                  <input
                    type="text"
                    name={TRAP_FIELD}
                    tabIndex={-1}
                    autoComplete="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-form-type="other"
                  />
                </label>
              </div>
              {result && !result.ok && (
                <Alert variant="error" role="alert">
                  <AlertDescription>{result.error}</AlertDescription>
                </Alert>
              )}
              <Button
                type="submit"
                size="lg"
                disabled={sending}
                className="self-start"
              >
                {sending ? "Sending…" : "Send message"}
              </Button>
            </Form>
          </>
        )}
      </main>
    </div>
  );
}
