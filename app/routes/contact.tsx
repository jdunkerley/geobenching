import { Form, Link, useActionData, useNavigation } from "react-router";
import { type SendResult, sendMessage } from "~/.server/contact";
import { bindings, currentUser, requireSameOrigin } from "~/.server/guard";
import { AppHeader } from "~/components/app-header";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { CONTACT_LIMITS as LIMITS } from "~/lib/contact";
import type { Route } from "./+types/contact";

export function meta() {
  return [{ title: "Contact · GeoBenching" }];
}

const FEEDBACK: Record<Exclude<SendResult, "sent">, string> = {
  invalid_topic: "Choose what your message is about.",
  invalid_reply_to: "Enter an email address we can reply to.",
  invalid_message: `Write a message of up to ${LIMITS.message} characters.`,
  busy: "We are receiving a lot of messages right now. Please try again tomorrow.",
};

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const form = await request.formData();
  // A field people never see: a bot that fills it in is told the message was sent, and nothing is stored.
  if (form.get("website")) return { ok: true as const };
  const result = await sendMessage(bindings().DB, {
    topic: form.get("topic"),
    replyTo: form.get("replyTo"),
    message: form.get("message"),
    userId: currentUser(context)?.id ?? null,
  });
  return result === "sent"
    ? { ok: true as const }
    : { ok: false as const, error: FEEDBACK[result] };
}

const TOPIC_LABELS = [
  ["privacy", "A request about my data (access, correction, deletion)"],
  ["complaint", "A complaint, including about how we handle data"],
  ["other", "Something else"],
] as const;

export default function Contact() {
  const result = useActionData<typeof action>();
  const sending = useNavigation().state === "submitting";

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
              Only we can read it. We will reply by email, within one month.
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
              Only we can read what you send. We reply by email within one
              month. See the{" "}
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
                  If it is about your account, say your display name. We will
                  never ask for your password.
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
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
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
