type Mutation<T> = { mutateAsync: (value: T) => Promise<unknown> };

/**
 * Submits a form's values through a TanStack Query mutation. Awaiting it
 * keeps the form in its submitting state until the server answers; a
 * failure is rendered from the mutation's `error`, so it isn't rethrown.
 */
export async function submitWith<T>(
  mutation: Mutation<T>,
  value: T,
): Promise<void> {
  try {
    await mutation.mutateAsync(value);
  } catch {
    // Shown by <FormError error={mutation.error} />.
  }
}
