import { useState } from "react";
import { invoke } from "../../../lib/electron";
import { useAuthStore } from "../../../stores/authStore";
import { useTierStore } from "../../../stores/tierStore";
import { UserIcon } from "@conduit/design-system/icons";
import { Tag, Button, Callout, EmptyState, Fact, FactList, ProgressBar, SettingsRow } from "@conduit/design-system";
import SignOutConfirm from "../../auth/SignOutConfirm";
import { CAPTION } from "../settings-styles";
import { SettingsSheet } from "../SettingsSection";

interface AccountTabProps {
  onClose: () => void;
}

const TRIAL_DAYS = 30;

export default function AccountTab({ onClose }: AccountTabProps) {
  const { user, profile, authMode, signOut } = useAuthStore();
  const { isTrialing, trialDaysRemaining } = useTierStore();
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);

  if (authMode === "local") {
    return (
      <EmptyState
        icon={UserIcon}
        title="Not signed in"
        description="Sign in for multi-device sync, cloud backup and more."
        action={
          <Button
            onClick={() => {
              onClose();
              useAuthStore.getState().exitToSignIn();
            }}
          >
            Sign in
          </Button>
        }
      />
    );
  }

  const trialUsed = Math.max(0, TRIAL_DAYS - trialDaysRemaining);
  return (
    <div className="space-y-6">
      <SettingsSheet content="text">
        <FactList>
          <Fact label="Email">
            {/* A Fact lines numbers up, and Inter's hyphen gets wider with them. */}
            <span className="flex flex-wrap items-center gap-2 normal-nums">
              <span className="min-w-0">{user?.email ?? "Not signed in"}</span>
              {authMode === "cached" && <Tag tone="warning">Offline</Tag>}
            </span>
          </Fact>
          {profile?.display_name && <Fact label="Display name"><span className="normal-nums">{profile.display_name}</span></Fact>}
          <Fact label="Plan">
            {profile?.tier?.display_name ?? "Free"}
            {isTrialing && " (trial)"}
          </Fact>
        </FactList>
      </SettingsSheet>

      {isTrialing && trialDaysRemaining >= 0 && (
        <SettingsSheet>
          <SettingsRow
            title="Trial"
            control={
              <>
                <span className={CAPTION}>{trialDaysRemaining} days left</span>
                <Button size="sm" onClick={() => invoke("auth_open_pricing")}>
                  Subscribe
                </Button>
              </>
            }
            description={
              profile?.trial_ends_at
                ? `Ends ${new Date(profile.trial_ends_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
                : undefined
            }
            wide
          >
            <ProgressBar label="Trial used" value={trialUsed} max={TRIAL_DAYS} />
          </SettingsRow>
        </SettingsSheet>
      )}

      {!isTrialing && profile?.has_used_trial && profile?.subscription_status !== "active" && (
        <Callout
          tone="warning"
          actions={
            <Button size="sm" onClick={() => invoke("auth_open_pricing")}>
              Subscribe
            </Button>
          }
        >
          Your trial has ended. Subscribe to keep using Pro features.
        </Callout>
      )}

      <div>
        <Button onClick={() => setShowSignOutConfirm(true)}>
          Sign out
        </Button>
        {showSignOutConfirm && (
          <SignOutConfirm
            layer="stacked"
            onCancel={() => setShowSignOutConfirm(false)}
            onConfirm={async () => {
              await signOut();
              onClose();
            }}
          />
        )}
      </div>
    </div>
  );
}
