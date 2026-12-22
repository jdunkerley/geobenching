/** Shared by the contact form and the server: what can be sent, and how long it may be. */
export const TOPICS = ["privacy", "complaint", "other"] as const;
export type Topic = (typeof TOPICS)[number];

export const CONTACT_LIMITS = { message: 2000, replyTo: 254 } as const;
