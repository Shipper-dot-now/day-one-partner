import Link from "next/link";

export function RecoveryHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="space-y-1">
      <h1 className="font-semibold text-3xl tracking-tight">{title}</h1>
      <p className="text-muted-foreground text-sm">{description}</p>
    </div>
  );
}

export function RecoveryLink({
  href = "/sign-in",
  children = "Back to sign in",
}: {
  href?: string;
  children?: string;
}) {
  return (
    <p className="text-center text-sm">
      <Link
        href={href}
        className="font-medium underline-offset-4 hover:underline"
      >
        {children}
      </Link>
    </p>
  );
}
