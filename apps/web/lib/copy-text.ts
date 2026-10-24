import { toast } from "sonner";

/**
 * Copies text and says so. Some browsers and embedded views refuse the
 * clipboard; then the person is told to copy it by hand instead of being
 * left wondering.
 */
export async function copyText(text: string, done: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
    return true;
  } catch {
    toast.error("Couldn't copy here. Select the text and copy it instead.");
    return false;
  }
}
