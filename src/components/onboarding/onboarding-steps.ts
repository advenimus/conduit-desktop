import chatStartImage from "../../assets/onboarding/chat-start.webp";
import chatStartLightImage from "../../assets/onboarding/chat-start-light.webp";
import chatApprovalImage from "../../assets/onboarding/chat-approval.webp";
import chatApprovalLightImage from "../../assets/onboarding/chat-approval-light.webp";
import vaultVideo from "../../assets/onboarding/vault.webm";
import trustedVaultsVideo from "../../assets/onboarding/trusted-vaults.webm";
import trustedVaultsLightVideo from "../../assets/onboarding/trusted-vaults-light.webm";
import externalAgentsVideo from "../../assets/onboarding/external-agents.webm";
import externalAgentsLightVideo from "../../assets/onboarding/external-agents-light.webm";
import yourPhoneVideo from "../../assets/onboarding/your-phone.webm";
import yourPhoneLightVideo from "../../assets/onboarding/your-phone-light.webm";
import vaultLightVideo from "../../assets/onboarding/vault-light.webm";
import connectionsVideo from "../../assets/onboarding/connections.webm";
import connectionsLightVideo from "../../assets/onboarding/connections-light.webm";
import organizeVideo from "../../assets/onboarding/organize.webm";
import organizeLightVideo from "../../assets/onboarding/organize-light.webm";
import cloudSyncVideo from "../../assets/onboarding/cloud-sync.webm";
import cloudSyncLightVideo from "../../assets/onboarding/cloud-sync-light.webm";
import teamVaultsVideo from "../../assets/onboarding/team-vaults.webm";
import teamVaultsLightVideo from "../../assets/onboarding/team-vaults-light.webm";
import permissionsVideo from "../../assets/onboarding/permissions.webm";
import permissionsLightVideo from "../../assets/onboarding/permissions-light.webm";
import auditTrailVideo from "../../assets/onboarding/audit-trail.webm";
import auditTrailLightVideo from "../../assets/onboarding/audit-trail-light.webm";
import type { ResolvedMode } from "../../lib/appearance/useAppearance";
import { EXTERNAL_AGENTS_PLACE, PHONE_PAGE } from "../../../electron/services/settings-pages";

export type TierLevel = "free" | "pro" | "teams";

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  details: string[];
  minTier: TierLevel;
  /** A real capture of the app, cropped to what the step talks about (scripts/verify/capture-tour.mjs and capture-whatsnew-chat.mjs), one per mode. */
  media: StepMedia;
}

export interface StepMedia {
  kind: "video" | "image";
  dark: string;
  light: string;
}

const video = (dark: string, light: string): StepMedia => ({ kind: "video", dark, light });
const image = (dark: string, light: string): StepMedia => ({ kind: "image", dark, light });

/** The capture that matches the window's mode, so a light window never shows a dark app. */
export function mediaFor(step: OnboardingStep, mode: ResolvedMode): { kind: StepMedia["kind"]; src: string } {
  return { kind: step.media.kind, src: step.media[mode] };
}

const TIER_ORDER: Record<TierLevel, number> = { free: 0, pro: 1, teams: 2 };

const PLAN_TAG: Readonly<Record<TierLevel, string | null>> = { free: null, pro: "Pro feature", teams: "Team feature" };

/** The plan a step needs, shown as a tag after its title; steps everyone gets carry none. */
export function planTagFor(step: OnboardingStep): string | null {
  return PLAN_TAG[step.minTier];
}

const allSteps: OnboardingStep[] = [
  // Free tier
  {
    id: "welcome",
    title: "What Conduit does",
    description:
      "Chat with your own Claude Code or Codex. It works with your servers while you stay in charge.",
    details: [
      "Ask in plain words, and see every action the agent takes in the chat",
      "You decide what it may do. It asks before it changes anything you did not allow",
      "SSH, RDP, VNC, web and terminal sessions open beside the chat",
      "Encrypted vaults keep your passwords and keys. Works on macOS, Windows and Linux",
    ],
    media: image(chatStartImage, chatStartLightImage),
    minTier: "free",
  },
  {
    id: "chats",
    title: "Chats and approvals",
    description:
      "Talk to Claude Code or Codex in the Chat tab. You decide what it may do in your vaults.",
    details: [
      "Ask: every action asks you first",
      "Ask for changes: looking is free, changes ask you",
      "Full auto: it runs without asking, but risky actions such as deleting files or revealing a secret always ask",
      "Every chat is saved, encrypted, on this computer",
    ],
    media: image(chatApprovalImage, chatApprovalLightImage),
    minTier: "free",
  },
  {
    id: "vault",
    title: "Your vaults",
    description:
      "Your logins live in encrypted vaults that only your master password opens.",
    details: [
      "Encrypted with a key made from your master password",
      "Vault files are portable, so you can move or back them up freely",
      "Open several vaults at once, for example work and personal, each with its own lock",
      "Auto-lock after inactivity to protect unattended sessions",
    ],
    media: video(vaultVideo, vaultLightVideo),
    minTier: "free",
  },
  {
    id: "trusted-vaults",
    title: "Trusted vaults",
    description:
      "Let agents keep using one vault while the window is closed or the screen is locked.",
    details: [
      "Trust a vault from its row in the Vaults panel",
      "Every other vault still locks as usual",
      "Signing out, or locking the vault yourself, ends the trust",
      "It also ends on its own if no agent uses the vault for 30 days",
    ],
    media: video(trustedVaultsVideo, trustedVaultsLightVideo),
    minTier: "free",
  },
  {
    id: "connections",
    title: "Connections and credentials",
    description:
      "Open SSH, RDP, VNC and web sessions. Saved logins fill in when you connect.",
    details: [
      "SSH terminals with full color, resize, and key forwarding",
      "RDP with clipboard sync, drive redirection, and dynamic resize",
      "VNC for screen sharing with multiple encoding support",
      "Web sessions for browser-based admin panels and dashboards",
    ],
    media: video(connectionsVideo, connectionsLightVideo),
    minTier: "free",
  },
  {
    id: "organize",
    title: "Organize your workspace",
    description:
      "Group entries in folders, star your favorites, and find anything with search.",
    details: [
      "Nested folders by environment, team or project, rearranged by drag and drop",
      "Star frequently used connections for one-click access",
      "Tags and search to filter across your entire vault",
      "Quick Connect for one-off sessions without saving",
    ],
    media: video(organizeVideo, organizeLightVideo),
    minTier: "free",
  },
  {
    id: "mcp-tools",
    title: "External agents",
    description:
      "Agents you run in your own terminal can use Conduit's tools, once you allow it.",
    details: [
      `Off until you turn on Allow external agents in ${EXTERNAL_AGENTS_PLACE}`,
      "Every request is approved and logged, the same as a chat's",
      "Read screens, navigate RDP sessions, and transfer files",
      "Tools, Agent activity lists everything an agent asked for",
    ],
    media: video(externalAgentsVideo, externalAgentsLightVideo),
    minTier: "free",
  },

  // Pro tier
  {
    id: "your-phone",
    title: "Your phone",
    description:
      "Pair your iPhone or iPad with a code, then read your chats and answer your agent from anywhere.",
    details: [
      `Pair in Settings, ${PHONE_PAGE}, and scan the code in Conduit on your phone`,
      "Answer an agent's question from the phone, with Face ID for actions that always ask",
      "The phone never sees your passwords and cannot take over a session",
    ],
    media: video(yourPhoneVideo, yourPhoneLightVideo),
    minTier: "pro",
  },
  {
    id: "multi-device-sync",
    title: "Multi-device sync",
    description:
      "Keep a vault in iCloud Drive, OneDrive, Dropbox or a network share and use it on every device.",
    details: [
      "Edits from each device merge field by field, even when made offline",
      "If two devices change the same field, you pick the version to keep",
      "Deleted items can be restored from Recently deleted",
      "Your vault stays in your own folder. Conduit's servers never see what is in it",
    ],
    media: video(cloudSyncVideo, cloudSyncLightVideo),
    minTier: "pro",
  },

  // Teams tier (3 additional)
  {
    id: "team-vaults",
    title: "Team vaults",
    description:
      "Share encrypted vaults with your team. Each member opens them with their own key.",
    details: [
      "Invite team members by email. They join with their own device key",
      "Zero-knowledge key exchange: credentials are never exposed in transit",
      "Per-member encryption means revoking access is instant and complete",
      "Team and personal vaults can be open together, each with its own section in the Vaults panel",
    ],
    media: video(teamVaultsVideo, teamVaultsLightVideo),
    minTier: "teams",
  },
  {
    id: "permissions",
    title: "Permissions and roles",
    description:
      "Control access at the folder level with admin, editor, and viewer roles.",
    details: [
      "Three roles: Admin (full control), Editor (modify), Viewer (read-only)",
      "Folder-level permissions for granular access control",
      "Permissions can only restrict. They never go beyond a member's vault role",
      "Admins manage membership, roles, and vault-wide settings",
    ],
    media: video(permissionsVideo, permissionsLightVideo),
    minTier: "teams",
  },
  {
    id: "audit-trail",
    title: "Audit trail",
    description:
      "Every action in a team vault is logged: who opened what, and when.",
    details: [
      "Full activity log: credential access, edits, member changes, and more",
      "Filter by action type, member, or date range",
      "2-year retention policy for compliance and security reviews",
      "Exportable logs for external audit tooling",
    ],
    media: video(auditTrailVideo, auditTrailLightVideo),
    minTier: "teams",
  },
];

export function getStepsForTier(tier: TierLevel): OnboardingStep[] {
  const maxOrder = TIER_ORDER[tier];
  return allSteps.filter((step) => TIER_ORDER[step.minTier] <= maxOrder);
}

export function getUserTierLevel(
  tierName: string | undefined,
  isTeamMember: boolean
): TierLevel {
  if (isTeamMember) return "teams";
  if (tierName?.toLowerCase() === "pro") return "pro";
  return "free";
}
