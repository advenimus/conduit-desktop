import { useAiStore } from "../../../stores/aiStore";
import { SettingsSection } from "../SettingsSection";
import SeePlansLink from "../../upgrade/SeePlansLink";
import { HINT } from "../settings-styles";

/**
 * Pre-generated QR code for the App Store listing (app id 6760924705).
 * It stands on white in every theme, which cameras read best.
 */
function AppStoreQrCode({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 31 31"
      shapeRendering="crispEdges"
      aria-label="QR code to download Conduit on the App Store"
    >
      <path fill="none" d="M0 0h31v31H0z" />
      <path
        stroke="currentColor"
        d="M1 1.5h7m2 0h1m1 0h1m3 0h5m2 0h7M1 2.5h1m5 0h1m2 0h1m1 0h2m4 0h1m2 0h1m1 0h1m5 0h1M1 3.5h1m1 0h3m1 0h1m1 0h4m2 0h1m1 0h1m3 0h1m1 0h1m1 0h3m1 0h1M1 4.5h1m1 0h3m1 0h1m1 0h2m2 0h1m4 0h1m1 0h1m2 0h1m1 0h3m1 0h1M1 5.5h1m1 0h3m1 0h1m1 0h2m1 0h1m1 0h3m2 0h3m1 0h1m1 0h3m1 0h1M1 6.5h1m5 0h1m1 0h1m1 0h7m1 0h1m1 0h1m1 0h1m5 0h1M1 7.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M9 8.5h1m3 0h2m1 0h2m2 0h2M1 9.5h1m1 0h5m4 0h1m2 0h2m1 0h1m1 0h1m2 0h5M1 10.5h1m1 0h1m2 0h1m1 0h1m2 0h3m3 0h1m2 0h4m1 0h1m3 0h1M6 11.5h2m1 0h1m1 0h3m2 0h2m1 0h1m1 0h1m1 0h2M3 12.5h2m5 0h2m3 0h3m1 0h2m1 0h2m1 0h2m1 0h1M1 13.5h1m1 0h1m1 0h1m1 0h1m2 0h3m4 0h2m5 0h1m1 0h2M4 14.5h3m1 0h5m1 0h3m3 0h6m3 0h1M1 15.5h1m3 0h3m1 0h2m3 0h4m1 0h1m2 0h1m2 0h3M2 16.5h1m5 0h1m1 0h1m3 0h1m2 0h1m1 0h3m3 0h1m2 0h1M2 17.5h3m1 0h4m1 0h2m2 0h6m3 0h1m1 0h2M1 18.5h1m2 0h1m1 0h1m2 0h2m1 0h2m2 0h1m1 0h3m2 0h3m1 0h1m1 0h1M1 19.5h1m1 0h3m1 0h1m3 0h1m1 0h1m2 0h1m1 0h1m2 0h2m2 0h1m1 0h1M1 20.5h1m4 0h1m8 0h3m3 0h2m2 0h1m2 0h1M1 21.5h1m1 0h3m1 0h1m1 0h1m1 0h1m4 0h1m1 0h1m2 0h5m1 0h3M9 22.5h1m1 0h2m1 0h2m2 0h2m1 0h1m3 0h5M1 23.5h7m2 0h1m2 0h3m3 0h3m1 0h1m1 0h3M1 24.5h1m5 0h1m1 0h1m3 0h2m5 0h2m3 0h1M1 25.5h1m1 0h3m1 0h1m1 0h1m2 0h2m1 0h1m2 0h1m2 0h5m1 0h1m1 0h1M1 26.5h1m1 0h3m1 0h1m1 0h1m1 0h4m4 0h1m4 0h1m1 0h2M1 27.5h1m1 0h3m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1m3 0h2m1 0h6M1 28.5h1m5 0h1m3 0h1m2 0h1m1 0h1m2 0h1m1 0h2m1 0h3m1 0h1M1 29.5h7m1 0h4m1 0h1m1 0h2m1 0h2m1 0h1m2 0h1m1 0h1"
      />
    </svg>
  );
}

export default function MobileTab() {
  const oneDeviceAtATime = useAiStore((s) => s.tierCapabilities?.vault_max_open_devices === 1);
  return (
    <SettingsSection title="Get the phone app" description="Conduit for iPhone and iPad takes your vaults with you and lets you answer your agent." content="text">
      <div className="flex items-center gap-4">
        <div className="shrink-0 rounded-lg border border-sheet-line bg-white p-2">
          <AppStoreQrCode className="size-24 text-black" />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-body text-ink">Scan the code with your iPhone or iPad camera to get Conduit from the App Store.</p>
          <p className={HINT}>
            Keep your vault file in iCloud Drive, OneDrive or Dropbox to open it on your phone too.
            {oneDeviceAtATime && " On the Free plan a vault can be open on one device at a time."}
            {oneDeviceAtATime && (
              <>
                {" "}
                <SeePlansLink />
              </>
            )}
          </p>
        </div>
      </div>
    </SettingsSection>
  );
}
