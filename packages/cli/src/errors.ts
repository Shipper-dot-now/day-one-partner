/**
 * An error meant for the person or agent at the terminal: its message is
 * printed as is and `exitCode` becomes the process's. 1 means the request or
 * tool failed; 2 means usage or authentication, which retrying won't fix.
 */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

export const USAGE = 2;
