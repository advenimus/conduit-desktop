import { useState, type ReactNode } from "react";
import { invoke } from "../../../lib/electron";
import { useAuthStore } from "../../../stores/authStore";
import { useTierStore } from "../../../stores/tierStore";
import { UserIcon } from "../../../lib/icons";
import { Tag, Button, Callout, EmptyState, SettingsRow } from "../../ui";
import SignOutConfirm from "../../auth/SignOutConfirm";
import { RowActions } from "../SettingsSection";

interface AccountTabProps {
  onClose: () => void;
}

const TRIAL_DAYS = 30;

/** A read-only value on the right of a row's title. */
function Value({ children }: { children: ReactNode }) {
  return (
    <RowActions>
      <span className="flex items-center gap-2 text-body text-ink-secondary">{children}</span>
    </RowActions>
  );
}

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
      <div>
        <SettingsRow
          title="Email"
          titleAside={
            <Value>
              {user?.email ?? "Not signed in"}
              {authMode === "cached" && <Tag tone="warning">Offline</Tag>}
            </Value>
          }
        />
        {profile?.display_name && <SettingsRow title="Display name" titleAside={<Value>{profile.display_name}</Value>} />}
        <SettingsRow
          title="Plan"
          titleAside={
            <Value>
              {profile?.tier?.display_name ?? "Free"}
              {isTrialing && " (trial)"}
              {profile?.is_team_member && <Tag tone="neutral">Team member</Tag>}
            </Value>
          }
        />
        {isTrialing && trialDaysRemaining >= 0 && (
          <SettingsRow
            title="Trial"
            titleAside={
              <RowActions>
                <span className="text-body text-ink-secondary tabular-nums">{trialDaysRemaining} days left</span>
                <Button size="sm" onClick={() => invoke("auth_open_pricing")}>
                  Subscribe
                </Button>
              </RowActions>
            }
            description={
              profile?.trial_ends_at
                ? `Ends ${new Date(profile.trial_ends_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
                : undefined
            }
          >
            <div className="h-1 w-full rounded-full bg-selected" role="progressbar" aria-label="Trial used" aria-valuemin={0} aria-valuemax={TRIAL_DAYS} aria-valuenow={trialUsed}>
              <div className="h-1 rounded-full bg-(--c-progress)" style={{ width: `${(trialUsed / TRIAL_DAYS) * 100}%` }} />
            </div>
          </SettingsRow>
        )}
      </div>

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
        <Button variant="ghost-danger" onClick={() => setShowSignOutConfirm(true)}>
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
