/**
 * The page where a new account enters the code emailed to it, then goes
 * on to `next`. `send` asks it to email a code first: for someone sent
 * there with none on its way.
 */
export function verifyEmailPath(input: {
  email: string;
  next: string;
  send?: boolean;
}): string {
  const query = new URLSearchParams({ email: input.email, next: input.next });
  if (input.send) query.set("send", "1");
  return `/verify-email?${query}`;
}
