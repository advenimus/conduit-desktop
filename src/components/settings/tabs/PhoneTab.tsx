import MobileTab from "./MobileTab";
import RemotesTab from "./RemotesTab";

/** One page for the phone: the phones paired to this computer, then where to get the app. */
export default function PhoneTab({ onClose }: { onClose: () => void }) {
  return (
    <div className="space-y-6">
      <RemotesTab onClose={onClose} />
      <MobileTab />
    </div>
  );
}
