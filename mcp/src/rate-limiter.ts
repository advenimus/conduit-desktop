/**
 * Simple token bucket rate limiter for MCP tools.
 *
 * Port of crates/conduit-mcp/src/rate_limit.rs
 *
 * Uses a basic token bucket algorithm instead of the governor crate.
 */

export interface ToolRateLimit {
  requestsPerMinute: number;
  burst: number;
}

interface BucketState {
  tokens: number;
  lastRefill: number;
  config: ToolRateLimit;
}

const DEFAULT_LIMIT: ToolRateLimit = {
  requestsPerMinute: 60,
  burst: 10,
};

export function defaultRateLimits(): Map<string, ToolRateLimit> {
  const limits = new Map<string, ToolRateLimit>();

  // Terminal tools
  limits.set('terminal_execute', { requestsPerMinute: 60, burst: 10 });
  limits.set('terminal_read_pane', { requestsPerMinute: 120, burst: 20 });
  limits.set('terminal_send_keys', { requestsPerMinute: 120, burst: 20 });
  limits.set('local_shell_create', { requestsPerMinute: 30, burst: 5 });

  // Screenshot tools - lower rate (expensive operation)
  limits.set('rdp_screenshot', { requestsPerMinute: 30, burst: 5 });
  limits.set('vnc_screenshot', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_screenshot', { requestsPerMinute: 30, burst: 5 });

  // RDP input tools
  limits.set('rdp_click', { requestsPerMinute: 60, burst: 10 });
  limits.set('rdp_type', { requestsPerMinute: 60, burst: 10 });
  limits.set('rdp_send_key', { requestsPerMinute: 60, burst: 10 });
  limits.set('rdp_mouse_move', { requestsPerMinute: 120, burst: 20 });
  limits.set('rdp_mouse_drag', { requestsPerMinute: 60, burst: 10 });
  limits.set('rdp_mouse_scroll', { requestsPerMinute: 120, burst: 20 });
  limits.set('rdp_resize', { requestsPerMinute: 6, burst: 2 });
  limits.set('rdp_get_dimensions', { requestsPerMinute: 120, burst: 20 });

  // VNC input tools
  limits.set('vnc_click', { requestsPerMinute: 60, burst: 10 });
  limits.set('vnc_type', { requestsPerMinute: 60, burst: 10 });
  limits.set('vnc_send_key', { requestsPerMinute: 60, burst: 10 });
  limits.set('vnc_mouse_move', { requestsPerMinute: 120, burst: 20 });
  limits.set('vnc_mouse_drag', { requestsPerMinute: 60, burst: 10 });
  limits.set('vnc_mouse_scroll', { requestsPerMinute: 120, burst: 20 });
  limits.set('vnc_get_dimensions', { requestsPerMinute: 120, burst: 20 });

  // Web input/navigation tools
  limits.set('website_read_content', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_navigate', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_click', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_click_element', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_type', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_send_key', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_fill_input', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_mouse_move', { requestsPerMinute: 120, burst: 20 });
  limits.set('website_mouse_drag', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_mouse_scroll', { requestsPerMinute: 120, burst: 20 });
  limits.set('website_get_dimensions', { requestsPerMinute: 120, burst: 20 });
  limits.set('website_get_elements', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_execute_js', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_list_tabs', { requestsPerMinute: 120, burst: 20 });
  limits.set('website_create_tab', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_close_tab', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_switch_tab', { requestsPerMinute: 60, burst: 10 });
  limits.set('website_go_back', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_go_forward', { requestsPerMinute: 30, burst: 5 });
  limits.set('website_reload', { requestsPerMinute: 30, burst: 5 });

  // Credential tools - strict rate limiting
  limits.set('credential_read', { requestsPerMinute: 10, burst: 2 });
  limits.set('credential_create', { requestsPerMinute: 30, burst: 5 });
  limits.set('credential_list', { requestsPerMinute: 60, burst: 10 });
  limits.set('credential_delete', { requestsPerMinute: 30, burst: 5 });
  limits.set('secret_create', { requestsPerMinute: 30, burst: 5 });
  limits.set('secret_rotate', { requestsPerMinute: 20, burst: 5 });
  limits.set('secret_commit', { requestsPerMinute: 20, burst: 5 });
  limits.set('secret_discard', { requestsPerMinute: 20, burst: 5 });
  limits.set('secret_capture', { requestsPerMinute: 20, burst: 5 });
  limits.set('secret_reveal', { requestsPerMinute: 10, burst: 2 });

  // Knowledge base
  limits.set('kb_context', { requestsPerMinute: 120, burst: 20 });
  limits.set('kb_search', { requestsPerMinute: 60, burst: 10 });
  limits.set('kb_read', { requestsPerMinute: 120, burst: 20 });
  limits.set('kb_write', { requestsPerMinute: 30, burst: 5 });
  limits.set('memory_save', { requestsPerMinute: 30, burst: 5 });
  limits.set('kb_log', { requestsPerMinute: 30, burst: 5 });
  limits.set('kb_verify', { requestsPerMinute: 30, burst: 5 });
  limits.set('kb_archive', { requestsPerMinute: 30, burst: 5 });
  limits.set('kb_import_notes', { requestsPerMinute: 10, burst: 2 });
  limits.set('kb_dismiss_migration', { requestsPerMinute: 30, burst: 5 });

  // Connection tools
  limits.set('connection_list', { requestsPerMinute: 60, burst: 10 });
  limits.set('connection_open', { requestsPerMinute: 30, burst: 5 });
  limits.set('connection_open_entry', { requestsPerMinute: 30, burst: 5 });
  limits.set('connection_close', { requestsPerMinute: 30, burst: 5 });

  // Entry / document tools
  limits.set('entry_info', { requestsPerMinute: 120, burst: 20 });
  limits.set('entry_update_notes', { requestsPerMinute: 30, burst: 5 });
  limits.set('entry_edit_notes', { requestsPerMinute: 30, burst: 5 });
  limits.set('document_read', { requestsPerMinute: 120, burst: 20 });
  limits.set('document_create', { requestsPerMinute: 30, burst: 5 });
  limits.set('document_update', { requestsPerMinute: 30, burst: 5 });
  limits.set('entry_list', { requestsPerMinute: 60, burst: 10 });
  limits.set('entry_search', { requestsPerMinute: 60, burst: 10 });
  limits.set('ssh_key_generate', { requestsPerMinute: 6, burst: 2 });
  limits.set('command_execute', { requestsPerMinute: 30, burst: 5 });

  // Scheduled chats: every change asks the user first
  limits.set('scheduled_chat_list', { requestsPerMinute: 60, burst: 10 });
  limits.set('scheduled_chat_create', { requestsPerMinute: 30, burst: 5 });
  limits.set('scheduled_chat_update', { requestsPerMinute: 30, burst: 5 });
  limits.set('scheduled_chat_delete', { requestsPerMinute: 30, burst: 5 });

  return limits;
}

export class RateLimitManager {
  private buckets = new Map<string, BucketState>();
  private config: Map<string, ToolRateLimit>;

  constructor(config: Map<string, ToolRateLimit>) {
    this.config = config;
  }

  private getBucket(tool: string): BucketState {
    let bucket = this.buckets.get(tool);
    if (!bucket) {
      const cfg = this.config.get(tool) ?? DEFAULT_LIMIT;
      bucket = {
        tokens: cfg.burst,
        lastRefill: Date.now(),
        config: cfg,
      };
      this.buckets.set(tool, bucket);
    }
    return bucket;
  }

  /**
   * Check if a request is allowed. Returns true if allowed, false if rate-limited.
   */
  check(tool: string): boolean {
    const bucket = this.getBucket(tool);
    const now = Date.now();
    const elapsedMs = now - bucket.lastRefill;

    // Refill tokens based on elapsed time
    const tokensToAdd = (elapsedMs / 60000) * bucket.config.requestsPerMinute;
    bucket.tokens = Math.min(bucket.config.burst, bucket.tokens + tokensToAdd);
    bucket.lastRefill = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return true;
    }

    return false;
  }
}
