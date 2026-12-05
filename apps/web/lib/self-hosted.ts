/**
 * A self-hosted build (the Docker image sets NEXT_PUBLIC_SELF_HOSTED=true
 * when it builds the dashboard). Its owners pay nobody, so the hosted
 * service's pricing and plan lines stay out of the dashboard.
 */
export const SELF_HOSTED = process.env.NEXT_PUBLIC_SELF_HOSTED === "true";
