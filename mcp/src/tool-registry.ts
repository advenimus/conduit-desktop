/** Every tool the MCP server offers, with the function that runs it. */

import type { ConduitClient } from './ipc-client.js';
import { TOOL_CLASSES, type ToolClass } from './tool-classes.js';

// Terminal tools
import {
  terminalExecuteDefinition, terminalExecute,
  terminalReadPaneDefinition, terminalReadPane,
  terminalSendKeysDefinition, terminalSendKeys,
  localShellCreateDefinition, localShellCreate,
} from './tools/terminal.js';

// RDP tools
import {
  rdpScreenshotDefinition, rdpScreenshot,
  rdpClickDefinition, rdpClick,
  rdpTypeDefinition, rdpType,
  rdpSendKeyDefinition, rdpSendKey,
  rdpMouseMoveDefinition, rdpMouseMove,
  rdpMouseDragDefinition, rdpMouseDrag,
  rdpMouseScrollDefinition, rdpMouseScroll,
  rdpResizeDefinition, rdpResize,
  rdpGetDimensionsDefinition, rdpGetDimensions,
} from './tools/rdp.js';

// VNC tools
import {
  vncScreenshotDefinition, vncScreenshot,
  vncClickDefinition, vncClick,
  vncTypeDefinition, vncType,
  vncSendKeyDefinition, vncSendKey,
  vncMouseMoveDefinition, vncMouseMove,
  vncMouseScrollDefinition, vncMouseScroll,
  vncMouseDragDefinition, vncMouseDrag,
  vncGetDimensionsDefinition, vncGetDimensions,
} from './tools/vnc.js';

// Web tools
import {
  websiteScreenshotDefinition, websiteScreenshot,
  websiteReadContentDefinition, websiteReadContent,
  websiteNavigateDefinition, websiteNavigate,
  websiteClickDefinition, websiteClick,
  websiteTypeDefinition, websiteType,
  websiteSendKeyDefinition, websiteSendKey,
  websiteMouseMoveDefinition, websiteMouseMove,
  websiteMouseDragDefinition, websiteMouseDrag,
  websiteMouseScrollDefinition, websiteMouseScroll,
  websiteGetDimensionsDefinition, websiteGetDimensions,
  websiteClickElementDefinition, websiteClickElement,
  websiteFillInputDefinition, websiteFillInput,
  websiteGetElementsDefinition, websiteGetElements,
  websiteExecuteJsDefinition, websiteExecuteJs,
  websiteListTabsDefinition, websiteListTabs,
  websiteCreateTabDefinition, websiteCreateTab,
  websiteCloseTabDefinition, websiteCloseTab,
  websiteSwitchTabDefinition, websiteSwitchTab,
  websiteGoBackDefinition, websiteGoBack,
  websiteGoForwardDefinition, websiteGoForward,
  websiteReloadDefinition, websiteReload,
} from './tools/web.js';

// Credential tools
import {
  credentialListDefinition, credentialList,
  credentialCreateDefinition, credentialCreate,
  credentialReadDefinition, credentialRead,
  credentialDeleteDefinition, credentialDelete,
} from './tools/credential.js';
import {
  secretCreateDefinition, secretCreate,
  secretRotateDefinition, secretRotate,
  secretCommitDefinition, secretCommit,
  secretDiscardDefinition, secretDiscard,
  secretCaptureDefinition, secretCapture,
  secretRevealDefinition, secretReveal,
} from './tools/secret.js';
import {
  kbContextDefinition, kbContext,
  kbSearchDefinition, kbSearch,
  kbReadDefinition, kbRead,
  kbWriteDefinition, kbWrite,
  kbLogDefinition, kbLog,
  kbVerifyDefinition, kbVerify,
  kbArchiveDefinition, kbArchive,
  kbImportNotesDefinition, kbImportNotes,
  kbDismissMigrationDefinition, kbDismissMigration,
} from './tools/knowledge.js';
import {
  memorySaveDefinition, memorySave,
  memoryForgetDefinition, memoryForget,
  memoryListDefinition, memoryList,
  memoryTidyDefinition, memoryTidy,
} from './tools/memory.js';

// Connection tools
import {
  connectionListDefinition, connectionList,
  connectionOpenDefinition, connectionOpen,
  connectionOpenEntryDefinition, connectionOpenEntry,
  connectionCloseDefinition, connectionClose,
} from './tools/connection.js';

// Command tools
import {
  commandExecuteDefinition, commandExecute,
} from './tools/command.js';

// Entry tools
import {
  entryInfoDefinition, entryInfo,
  documentReadDefinition, documentRead,
  entryUpdateNotesDefinition, entryUpdateNotes,
  entryEditNotesDefinition, entryEditNotes,
  documentCreateDefinition, documentCreate,
  documentUpdateDefinition, documentUpdate,
  entryListDefinition, entryList,
  entrySearchDefinition, entrySearch,
  sshKeyGenerateDefinition, sshKeyGenerate,
} from './tools/entry.js';

// Scheduled chat tools
import {
  scheduledChatListDefinition, scheduledChatList,
  scheduledChatCreateDefinition, scheduledChatCreate,
  scheduledChatUpdateDefinition, scheduledChatUpdate,
  scheduledChatDeleteDefinition, scheduledChatDelete,
} from './tools/scheduled.js';

export type ToolHandler = (client: ConduitClient, args: Record<string, unknown>) => Promise<unknown>;

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolEntry {
  definition: ToolDefinition;
  handler: ToolHandler;
}

export function buildToolRegistry(classes: Readonly<Record<string, ToolClass>> = TOOL_CLASSES): Map<string, ToolEntry> {
  const registry = new Map<string, ToolEntry>();

  function add(def: ToolDefinition, handler: ToolHandler) {
    if (!Object.hasOwn(classes, def.name)) throw new Error(`${def.name} has no tool class`);
    registry.set(def.name, { definition: def, handler });
  }

  // Terminal
  add(terminalExecuteDefinition(), terminalExecute as ToolHandler);
  add(terminalReadPaneDefinition(), terminalReadPane as ToolHandler);
  add(terminalSendKeysDefinition(), terminalSendKeys as ToolHandler);
  add(localShellCreateDefinition(), localShellCreate as ToolHandler);

  // RDP
  add(rdpScreenshotDefinition(), rdpScreenshot as ToolHandler);
  add(rdpClickDefinition(), rdpClick as ToolHandler);
  add(rdpTypeDefinition(), rdpType as ToolHandler);
  add(rdpSendKeyDefinition(), rdpSendKey as ToolHandler);
  add(rdpMouseMoveDefinition(), rdpMouseMove as ToolHandler);
  add(rdpMouseDragDefinition(), rdpMouseDrag as ToolHandler);
  add(rdpMouseScrollDefinition(), rdpMouseScroll as ToolHandler);
  add(rdpResizeDefinition(), rdpResize as ToolHandler);
  add(rdpGetDimensionsDefinition(), rdpGetDimensions as ToolHandler);

  // VNC
  add(vncScreenshotDefinition(), vncScreenshot as ToolHandler);
  add(vncClickDefinition(), vncClick as ToolHandler);
  add(vncTypeDefinition(), vncType as ToolHandler);
  add(vncSendKeyDefinition(), vncSendKey as ToolHandler);
  add(vncMouseMoveDefinition(), vncMouseMove as ToolHandler);
  add(vncMouseScrollDefinition(), vncMouseScroll as ToolHandler);
  add(vncMouseDragDefinition(), vncMouseDrag as ToolHandler);
  add(vncGetDimensionsDefinition(), vncGetDimensions as ToolHandler);

  // Web
  add(websiteScreenshotDefinition(), websiteScreenshot as ToolHandler);
  add(websiteReadContentDefinition(), websiteReadContent as ToolHandler);
  add(websiteNavigateDefinition(), websiteNavigate as ToolHandler);
  add(websiteClickDefinition(), websiteClick as ToolHandler);
  add(websiteTypeDefinition(), websiteType as ToolHandler);
  add(websiteSendKeyDefinition(), websiteSendKey as ToolHandler);
  add(websiteMouseMoveDefinition(), websiteMouseMove as ToolHandler);
  add(websiteMouseDragDefinition(), websiteMouseDrag as ToolHandler);
  add(websiteMouseScrollDefinition(), websiteMouseScroll as ToolHandler);
  add(websiteGetDimensionsDefinition(), websiteGetDimensions as ToolHandler);
  add(websiteClickElementDefinition(), websiteClickElement as ToolHandler);
  add(websiteFillInputDefinition(), websiteFillInput as ToolHandler);
  add(websiteGetElementsDefinition(), websiteGetElements as ToolHandler);
  add(websiteExecuteJsDefinition(), websiteExecuteJs as ToolHandler);
  add(websiteListTabsDefinition(), websiteListTabs as ToolHandler);
  add(websiteCreateTabDefinition(), websiteCreateTab as ToolHandler);
  add(websiteCloseTabDefinition(), websiteCloseTab as ToolHandler);
  add(websiteSwitchTabDefinition(), websiteSwitchTab as ToolHandler);
  add(websiteGoBackDefinition(), websiteGoBack as ToolHandler);
  add(websiteGoForwardDefinition(), websiteGoForward as ToolHandler);
  add(websiteReloadDefinition(), websiteReload as ToolHandler);

  // Credentials
  add(credentialListDefinition(), credentialList as ToolHandler);
  add(credentialCreateDefinition(), credentialCreate as ToolHandler);
  add(credentialReadDefinition(), credentialRead as ToolHandler);
  add(credentialDeleteDefinition(), credentialDelete as ToolHandler);

  // Secrets
  add(secretCreateDefinition(), secretCreate as ToolHandler);
  add(secretRotateDefinition(), secretRotate as ToolHandler);
  add(secretCommitDefinition(), secretCommit as ToolHandler);
  add(secretDiscardDefinition(), secretDiscard as ToolHandler);
  add(secretCaptureDefinition(), secretCapture as ToolHandler);
  add(secretRevealDefinition(), secretReveal as ToolHandler);

  // Knowledge base
  add(kbContextDefinition(), kbContext as ToolHandler);
  add(kbSearchDefinition(), kbSearch as ToolHandler);
  add(kbReadDefinition(), kbRead as ToolHandler);
  add(kbWriteDefinition(), kbWrite as ToolHandler);
  add(kbLogDefinition(), kbLog as ToolHandler);
  add(kbVerifyDefinition(), kbVerify as ToolHandler);
  add(kbArchiveDefinition(), kbArchive as ToolHandler);
  add(kbImportNotesDefinition(), kbImportNotes as ToolHandler);
  add(kbDismissMigrationDefinition(), kbDismissMigration as ToolHandler);
  add(memorySaveDefinition(), memorySave as ToolHandler);
  add(memoryForgetDefinition(), memoryForget as ToolHandler);
  add(memoryListDefinition(), memoryList as ToolHandler);
  add(memoryTidyDefinition(), memoryTidy as ToolHandler);

  // Connections
  add(connectionListDefinition(), connectionList as ToolHandler);
  add(connectionOpenDefinition(), connectionOpen as ToolHandler);
  add(connectionOpenEntryDefinition(), connectionOpenEntry as ToolHandler);
  add(connectionCloseDefinition(), connectionClose as ToolHandler);

  // Command
  add(commandExecuteDefinition(), commandExecute as ToolHandler);

  // Entry
  add(entryInfoDefinition(), entryInfo as ToolHandler);
  add(entryUpdateNotesDefinition(), entryUpdateNotes as ToolHandler);
  add(entryEditNotesDefinition(), entryEditNotes as ToolHandler);
  add(documentReadDefinition(), documentRead as ToolHandler);
  add(documentCreateDefinition(), documentCreate as ToolHandler);
  add(documentUpdateDefinition(), documentUpdate as ToolHandler);
  add(entryListDefinition(), entryList as ToolHandler);
  add(entrySearchDefinition(), entrySearch as ToolHandler);
  add(sshKeyGenerateDefinition(), sshKeyGenerate as ToolHandler);

  // Scheduled chats
  add(scheduledChatListDefinition(), scheduledChatList as ToolHandler);
  add(scheduledChatCreateDefinition(), scheduledChatCreate as ToolHandler);
  add(scheduledChatUpdateDefinition(), scheduledChatUpdate as ToolHandler);
  add(scheduledChatDeleteDefinition(), scheduledChatDelete as ToolHandler);

  return registry;
}
