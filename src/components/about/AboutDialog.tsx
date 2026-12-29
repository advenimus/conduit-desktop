import { useState, useEffect } from "react";
import { useAppIcon } from "../../hooks/useAppIcon";
import { invoke } from "../../lib/electron";
import { Button, Dialog, IconButton } from "@conduit/design-system";
import BetaPill from "../common/BetaPill";

interface AboutDialogProps {
  onClose: () => void;
}

export default function AboutDialog({ onClose }: AboutDialogProps) {
  const appIcon = useAppIcon();
  const [version, setVersion] = useState("");

  useEffect(() => {
    invoke<string>("app_get_version")
      .then(setVersion)
      .catch(() => setVersion(""));
  }, []);

  return (
    <Dialog open title="About Conduit" onClose={onClose} closeOnScrim width={384} layout="custom">
      <div className="flex items-center justify-end px-3 pt-4">
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>

      <div className="flex flex-col items-center px-6 pb-8 text-center">
        <img src={appIcon} alt="" className="size-12" />
        <h1 className="mt-4 text-title font-semibold text-ink">Conduit</h1>
        {version && (
          <p className="mt-1 flex items-center justify-center gap-2 text-meta text-ink-muted">
            Version {version}
            <BetaPill version={version} />
          </p>
        )}
        <p className="mt-4 text-body text-ink-secondary">Chat with your AI agent. You stay in charge.</p>
        <Button variant="link" className="mt-4" onClick={() => invoke("auth_open_website")}>
          conduitdesktop.com
        </Button>
      </div>
    </Dialog>
  );
}
