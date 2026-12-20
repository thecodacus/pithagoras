import { sandboxOn } from "../sandbox/policy.js";

/**
 * pi's bash tool as the portal gives it to the agent: a command run without a timeout is stopped once it has printed
 * nothing for a while, so a server started in the foreground or a prompt waiting for input does not hold the chat for
 * hours. Each new piece of output, on stdout or stderr, starts the count again. A command given a timeout is held to
 * that alone, as pi holds it. The user's own `!` commands and the Terminal panel run elsewhere and are not stopped.
 */

/** How long a command the agent runs without a timeout may print nothing before it is stopped. */
export const BASH_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

/** What pi's bash tool runs a command with (pi's BashOperations). */
interface BashOperations {
  exec(
    command: string,
    cwd: string,
    options: { onData: (data: Buffer) => void; signal?: AbortSignal; timeout?: number; env?: NodeJS.ProcessEnv },
  ): Promise<{ exitCode: number | null }>;
}

/** What pi's createBashToolDefinition is given, of what the portal gives it. */
interface BashToolOptions {
  commandPrefix?: string;
  shellPath?: string;
  spawnHook?: (context: { command: string; cwd: string; env: NodeJS.ProcessEnv }) => { command: string; cwd: string; env: NodeJS.ProcessEnv };
}

/**
 * pi's operations, stopping a command given no timeout once `idleMs` pass with no output. The stop is pi's own abort,
 * which kills the command's whole process tree as its timeout does, and it is handed back to pi as a timeout, so that
 * pi gives the output so far with it.
 */
function stopWhenQuiet(ops: BashOperations, idleMs: number): BashOperations {
  return {
    async exec(command, cwd, options) {
      if (options.timeout !== undefined) return ops.exec(command, cwd, options);
      const quiet = new AbortController();
      const timer = setTimeout(() => quiet.abort(), idleMs);
      const onData = (data: Buffer) => {
        timer.refresh();
        options.onData(data);
      };
      const signal = options.signal ? AbortSignal.any([options.signal, quiet.signal]) : quiet.signal;
      try {
        return await ops.exec(command, cwd, { ...options, onData, signal });
      } catch (e) {
        // pi says `timeout:<seconds>` as "Command timed out after <seconds> seconds", after the output.
        if (quiet.signal.aborted && !options.signal?.aborted) throw new Error(`timeout:${idleMs / 1000}`);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * pi's bash tool definition, made by pi with `options`, that stops a command run without a timeout after `idleMs` of
 * no output. Its description tells the model so, and the result of such a stop says it in place of pi's line for a
 * timeout the model never gave.
 */
export function bashTool(pi: any, cwd: string, options: BashToolOptions, idleMs = BASH_IDLE_TIMEOUT_MS) {
  const operations = stopWhenQuiet(pi.createLocalBashOperations({ shellPath: options.shellPath }), idleMs);
  const tool = pi.createBashToolDefinition(cwd, { ...options, operations });
  const seconds = idleMs / 1000;
  const timedOut = `Command timed out after ${seconds} seconds`;
  return {
    ...tool,
    description: `${tool.description} Without a timeout, a command is stopped once it has printed nothing for ${seconds} seconds: give a timeout to a command that may stay quiet for longer.`,
    async execute(toolCallId: string, params: { command: string; timeout?: number }, signal?: AbortSignal, onUpdate?: unknown, ctx?: unknown) {
      try {
        return await tool.execute(toolCallId, params, signal, onUpdate, ctx);
      } catch (e) {
        if (params.timeout === undefined && e instanceof Error && e.message.endsWith(timedOut)) {
          throw new Error(`${e.message.slice(0, -timedOut.length)}Command stopped after ${seconds} seconds with no output`);
        }
        throw e;
      }
    },
  };
}

/**
 * The portal's own extension that gives pi's bash again, stopping a quiet command, while the sandbox is off: on, the
 * sandbox's bash does (sandbox/tools.ts). The shell's command prefix and path are pi's settings for the chat, read as
 * pi reads them for its own bash, at each load. Replaceable, so an installed extension that brings its own `bash` takes
 * its place as it took pi's own.
 */
export function shellTool(pi: any, cwd: string, settings: { getShellCommandPrefix(): string | undefined; getShellPath(): string | undefined }) {
  return (ext: any) => {
    if (sandboxOn()) return;
    ext.registerTool(bashTool(pi, cwd, { commandPrefix: settings.getShellCommandPrefix(), shellPath: settings.getShellPath() }));
  };
}
