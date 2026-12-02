#!/usr/bin/env node
/**
 * Conduit MCP Server - main entry point.
 *
 * Port of crates/conduit-mcp/src/bin/main.rs + crates/conduit-mcp/src/server.rs
 *
 * MCP server with stdio transport using @modelcontextprotocol/sdk.
 * Connects to the main Conduit Electron app via Unix socket IPC.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { ConduitClient, runWithCallSignal, type TierInfo } from './ipc-client.js';
import { RateLimitManager, defaultRateLimits } from './rate-limiter.js';
import { AuditLogger } from './audit.js';
import { track } from './analytics.js';
import { isTextResult } from './tool-result.js';
import { toolErrorBody } from './tool-error.js';
import { buildToolRegistry } from './tool-registry.js';

const VERSION = '0.1.0';

// ---------- CLI argument handling ----------

function printHelp(): void {
  process.stderr.write(`Conduit MCP Server

An MCP server for the Conduit remote connection manager.

USAGE:
    conduit-mcp [OPTIONS]

OPTIONS:
    --version    Print version information
    --help       Print this help message

The server uses stdio transport and communicates with the main Conduit
application via IPC.

For Claude Code integration:
    claude config add mcp conduit --command "node /path/to/mcp/dist/index.js"
`);
}

function printVersion(): void {
  process.stderr.write(`conduit-mcp ${VERSION}\n`);
}

// Every MCP client shows these to its model, including agents without Conduit's CLAUDE.md/AGENTS.md.
const SERVER_INSTRUCTIONS = [
  'Conduit holds the user\'s servers, sessions, credentials and a knowledge base about each of them.',
  'Knowledge: before working on an asset, call entry_info (its knowledge block lists what applies) or kb_context, and read the relevant articles with kb_read.',
  'As you work, record what a future session would need: kb_write for findings, procedures and fixes (it saves at once; the user can review and undo), kb_log for each change you make on a system, kb_verify when you confirm or disprove an article.',
  'Conduit\'s knowledge base is your memory for the user\'s systems: save facts about an asset (including what the user tells you) with kb_write, not in your own memory or files, so other devices and agents see them.',
  'If entry_info says the notes look like a knowledge base, offer once to move them with kb_import_notes; if the user declines, call kb_dismiss_migration.',
  'Secrets: you never need to see a password to use it. Put refs like {{secret:<id>}} or {{cred:<id>}} into typing tools and Conduit types the value. It types a secret straight away only into a session of the asset it belongs to; anywhere else (a local shell, a server you name, another asset, a page off the saved site) the user is asked first.',
  'Make new passwords with secret_create (generate) and change them with secret_rotate, then secret_commit. Never write a plain password into notes or articles.',
  'Ask to reveal a plain value (credential_read reveal, secret_reveal) only when it must be shown to the user; they approve each time.',
].join(' ');

// ---------- Main ----------

async function main(): Promise<void> {
  // Handle CLI args
  const args = process.argv.slice(2);
  for (const arg of args) {
    switch (arg) {
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      case '--version':
      case '-V':
        printVersion();
        process.exit(0);
        break;
      default:
        process.stderr.write(`Unknown argument: ${arg}\n`);
        printHelp();
        process.exit(1);
    }
  }

  process.stderr.write(`Starting Conduit MCP server v${VERSION}\n`);

  // Initialize audit logger
  const auditLogger = AuditLogger.create();

  // Initialize rate limiter
  const rateLimiter = new RateLimitManager(defaultRateLimits());

  // Try to connect to Conduit app
  let client: ConduitClient | null = null;
  try {
    client = await ConduitClient.connect();
    process.stderr.write('Connected to Conduit app\n');
  } catch (e) {
    process.stderr.write(
      `Failed to connect to Conduit app: ${e}. Running in standalone mode.\n`,
    );
  }

  // Cached tier info (refetched periodically from the main app)
  let cachedTier: TierInfo | null = null;
  let tierFetchedAt = 0;
  const TIER_CACHE_MS = 60_000; // 1 minute

  async function getTier(): Promise<TierInfo> {
    const now = Date.now();
    if (cachedTier && now - tierFetchedAt < TIER_CACHE_MS) {
      return cachedTier;
    }
    if (!client) {
      return { tier_name: 'free', authenticated: false };
    }
    try {
      cachedTier = await client.getTierInfo();
      tierFetchedAt = now;
      return cachedTier;
    } catch (err) {
      process.stderr.write(`[mcp] getTierInfo failed: ${err instanceof Error ? err.message : String(err)}\n`);
      return cachedTier ?? { tier_name: 'free', authenticated: false };
    }
  }

  let firstCallTracked = false;

  // Build tool registry
  const toolRegistry = buildToolRegistry();

  // Create MCP server
  const server = new Server(
    {
      name: 'conduit',
      version: VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: SERVER_INSTRUCTIONS,
    },
  );

  server.oninitialized = () => client?.setClientName(server.getClientVersion()?.name);

  // Handle list tools
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = Array.from(toolRegistry.values()).map((entry) => entry.definition);
    return { tools };
  });

  // Handle call tool
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const toolName = request.params.name;
    const toolArgs = (request.params.arguments ?? {}) as Record<string, unknown>;

    const entry = toolRegistry.get(toolName);
    if (!entry) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool: ${toolName}` }) }],
        isError: true,
      };
    }

    // Check per-minute rate limit
    if (!rateLimiter.check(toolName)) {
      auditLogger.logRateLimited(toolName, 'mcp-client', toolArgs);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: `Rate limit exceeded for tool: ${toolName}` }),
          },
        ],
        isError: true,
      };
    }

    // Check that we have a client connection
    if (!client) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'Not connected to Conduit app',
              reason: 'Conduit MCP tools require an active connection to the Conduit desktop app. '
                + 'Please make sure the Conduit app is running and your vault is unlocked.',
            }),
          },
        ],
        isError: true,
      };
    }

    const start = Date.now();
    // Argument names only: values can hold passwords, notes or typed secrets.
    const argNames = Object.keys(toolArgs);
    process.stderr.write(`[mcp] Tool call: ${toolName}${argNames.length ? ` (${argNames.join(', ')})` : ''}\n`);

    try {
      const result = await runWithCallSignal(extra.signal, () => entry.handler(client!, toolArgs));
      const durationMs = Date.now() - start;
      auditLogger.logSuccess(toolName, 'mcp-client', toolArgs, durationMs);
      process.stderr.write(`[mcp] Tool ${toolName} completed (${durationMs}ms)\n`);

      // Session-scoped rather than persistent: a per-install "first tool call
      // ever" counter would require extra state tracking and isn't worth it.
      if (!firstCallTracked) {
        firstCallTracked = true;
        const tier = await getTier();
        track('mcp.first_call', { tier: tier.tier_name, tool: toolName });
      }

      // Long multi-line text (command output, screens) goes in its own block, unescaped.
      if (isTextResult(result)) {
        return {
          content: [
            { type: 'text', text: JSON.stringify(result.metadata, null, 2) },
            { type: 'text', text: result.text },
          ],
        };
      }

      // If result contains a base64 image, return it as a native MCP image content block.
      // This lets Claude process the image via vision (~1-2K tokens) instead of tokenizing
      // the entire base64 string as text (~15-500K tokens per screenshot).
      if (result && typeof result === 'object' && 'image' in result) {
        const { image, format, ...metadata } = result as Record<string, unknown>;
        const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
        const content: Array<{ type: string; [key: string]: unknown }> = [
          { type: 'image', data: image as string, mimeType },
        ];
        if (Object.keys(metadata).length > 0) {
          content.push({ type: 'text', text: JSON.stringify(metadata, null, 2) });
        }
        return { content };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (e) {
      const durationMs = Date.now() - start;
      const body = toolErrorBody(e);
      auditLogger.logError(toolName, 'mcp-client', toolArgs, body.error, durationMs);
      process.stderr.write(`[mcp] Tool ${toolName} ERROR (${durationMs}ms): ${body.error}\n`);

      return {
        content: [{ type: 'text', text: JSON.stringify(body) }],
        isError: true,
      };
    }
  });

  process.stderr.write('MCP server ready, waiting for requests...\n');

  // Run with stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((e) => {
  process.stderr.write(`Fatal error: ${e}\n`);
  process.exit(1);
});
