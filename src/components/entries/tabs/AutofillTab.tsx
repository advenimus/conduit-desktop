import type { WebAutofillConfig, WebGlobalDefaults } from "../../../types/entry";
import DefaultableCheckbox from "../DefaultableCheckbox";
import FormRows from "../FormRows";
import Field from "../Field";
import { Checkbox, InlineCode, SectionHeader, TextInput } from "@conduit/design-system";
import { loginPatternProblem } from "../../../../electron/services/web/login-pattern";

interface AutofillTabProps {
  config: Partial<WebAutofillConfig>;
  onChange: (config: Partial<WebAutofillConfig>) => void;
  globalDefaults: WebGlobalDefaults;
}


export default function AutofillTab({ config, onChange, globalDefaults }: AutofillTabProps) {
  const update = (partial: Partial<WebAutofillConfig>) => {
    onChange({ ...config, ...partial });
  };

  // Effective enabled: per-entry override or global default
  const effectiveEnabled = config.enabled ?? globalDefaults.autofillEnabled;

  return (
    <div className="space-y-4">
      <FormRows>
        <DefaultableCheckbox
          value={config.enabled}
          defaultValue={globalDefaults.autofillEnabled}
          label="Enable autofill"
          description="Shows a button in web sessions that fills the login form with this entry's login."
          onChange={(v) => update({ enabled: v })}
        />
      </FormRows>

      {effectiveEnabled && (
        <>
          <Field
            label="Login URL pattern"
            description="Autofill works only on pages whose URL matches this regular expression. Leave empty for any page."
            error={loginPatternProblem(config.loginUrlPattern)}
          >
            <TextInput
              value={config.loginUrlPattern ?? ""}
              onChange={(e) => update({ loginUrlPattern: e.target.value || undefined })}
              placeholder="e.g., /login|signin|auth/"
            />
          </Field>

          <Checkbox
            checked={config.multiStepLogin ?? false}
            onChange={(checked) => update({ multiStepLogin: checked })}
            description="For sites that ask for the username and password on separate pages, such as Microsoft, Google and Okta."
          >
            Multi-step login
          </Checkbox>

          {/* 24px above a new group of fields. */}
          <div className="pt-2">
            <SectionHeader
              title="Form fields"
              description={<>Leave empty to find them automatically, or enter a CSS selector such as <InlineCode>#email</InlineCode>.</>}
            />
            <div className="space-y-4 pt-1">
              <Field label="Username field">
                <TextInput
                  value={config.usernameSelector ?? ""}
                  onChange={(e) => update({ usernameSelector: e.target.value || undefined })}
                  placeholder="Auto-detect"
                />
              </Field>
              <Field label="Password field">
                <TextInput
                  value={config.passwordSelector ?? ""}
                  onChange={(e) => update({ passwordSelector: e.target.value || undefined })}
                  placeholder="Auto-detect"
                />
              </Field>
              <Field label="Submit or next button">
                <TextInput
                  value={config.submitSelector ?? ""}
                  onChange={(e) => update({ submitSelector: e.target.value || undefined })}
                  placeholder="Auto-detect"
                />
              </Field>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
