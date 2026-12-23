#!/bin/bash

# Conduit MCP Server Installation Script for Claude Code
# Usage: ./install-mcp.sh [path-to-conduit-mcp-program]
#
# Conduit's MCP server runs in the agent helper, a program of its own, so it needs no Node.js:
#   macOS app:   /Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp
#   Windows app: %LOCALAPPDATA%/Programs/Conduit/resources/agent-helper/conduit-mcp.exe
#   Linux app:   /opt/Conduit/resources/agent-helper/conduit-mcp
#   Development: ./mcp/helper/<platform>-<arch>/conduit-mcp (npm run build makes it)

set -e

CONDUIT_MCP_PROGRAM=""

# Check explicit argument first
if [ -n "$1" ] && [ -f "$1" ]; then
    CONDUIT_MCP_PROGRAM="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
fi

# Check development location (relative to script)
if [ -z "$CONDUIT_MCP_PROGRAM" ]; then
    SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
    PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
    case "$(uname -s)-$(uname -m)" in
        Darwin-arm64) TARGET="darwin-arm64" ;;
        Darwin-x86_64) TARGET="darwin-x64" ;;
        Linux-x86_64) TARGET="linux-x64" ;;
        Linux-aarch64) TARGET="linux-arm64" ;;
        *) TARGET="" ;;
    esac
    if [ -n "$TARGET" ] && [ -f "$PROJECT_ROOT/mcp/helper/$TARGET/conduit-mcp" ]; then
        CONDUIT_MCP_PROGRAM="$PROJECT_ROOT/mcp/helper/$TARGET/conduit-mcp"
    fi
fi

# Check packaged app locations
if [ -z "$CONDUIT_MCP_PROGRAM" ]; then
    if [ -f "/Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp" ]; then
        CONDUIT_MCP_PROGRAM="/Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp"
    elif [ -f "/opt/Conduit/resources/agent-helper/conduit-mcp" ]; then
        CONDUIT_MCP_PROGRAM="/opt/Conduit/resources/agent-helper/conduit-mcp"
    fi
fi

# Windows check (when running in Git Bash / WSL)
if [ -z "$CONDUIT_MCP_PROGRAM" ] && [ -n "$LOCALAPPDATA" ]; then
    WIN_PATH="$LOCALAPPDATA/Programs/Conduit/resources/agent-helper/conduit-mcp.exe"
    if [ -f "$WIN_PATH" ]; then
        CONDUIT_MCP_PROGRAM="$WIN_PATH"
    fi
fi

if [ -z "$CONDUIT_MCP_PROGRAM" ]; then
    echo "Error: Conduit's agent helper (conduit-mcp) was not found"
    echo ""
    echo "Searched locations:"
    echo "  macOS app:   /Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp"
    echo "  Linux app:   /opt/Conduit/resources/agent-helper/conduit-mcp"
    echo "  Development: ./mcp/helper/<platform>-<arch>/conduit-mcp"
    echo ""
    echo "Please either:"
    echo "  1. Build it: npm run build"
    echo "  2. Install the Conduit app"
    echo "  3. Specify the path: $0 /path/to/conduit-mcp"
    exit 1
fi

echo "Installing Conduit MCP server to Claude Code..."
echo "Program: $CONDUIT_MCP_PROGRAM"
echo ""

# Check if claude CLI is available
if ! command -v claude &> /dev/null; then
    echo "Warning: 'claude' CLI not found in PATH"
    echo ""
    echo "Manual configuration:"
    echo "Add the following to your Claude Code MCP config:"
    echo ""
    echo "  Name: conduit"
    echo "  Command: \"$CONDUIT_MCP_PROGRAM\""
    echo ""
    exit 0
fi

# Add to Claude Code
claude mcp add conduit -- "$CONDUIT_MCP_PROGRAM"

echo ""
echo "Conduit MCP server added to Claude Code!"
echo ""
echo "Available tools:"
echo "  Terminal:"
echo "    - terminal_execute: Execute commands in a terminal session"
echo "    - terminal_read_pane: Read terminal buffer content"
echo "    - terminal_send_keys: Send keyboard input (supports Ctrl+C, etc.)"
echo "    - local_shell_create: Create a local shell session"
echo ""
echo "  Credentials:"
echo "    - credential_list: List stored credentials (metadata only)"
echo "    - credential_create: Store a new credential"
echo "    - credential_read: Retrieve credential (requires user approval)"
echo "    - credential_delete: Delete a credential"
echo ""
echo "  Connections:"
echo "    - connection_list: List active connections"
echo "    - connection_open: Open SSH/RDP/VNC connection"
echo "    - connection_close: Close a connection"
echo ""
echo "  RDP:"
echo "    - rdp_screenshot, rdp_click, rdp_type, rdp_send_key"
echo "    - rdp_mouse_move, rdp_mouse_drag, rdp_get_dimensions"
echo ""
echo "  VNC:"
echo "    - vnc_screenshot, vnc_click, vnc_type, vnc_send_key"
echo "    - vnc_mouse_move, vnc_get_dimensions"
echo ""
echo "  Web:"
echo "    - website_screenshot, website_read_content, website_navigate"
echo ""
echo "Example usage:"
echo "  claude \"Create a local shell and run 'ls -la'\""
echo "  claude \"List all stored credentials\""
echo "  claude \"Open an SSH connection to myserver.com\""
