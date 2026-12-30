import { Button, Card, Fact, FactList } from "@conduit/design-system";
import type { CertWarning } from "../../../stores/webTabStore";
import { SessionPage, SessionPageTitle } from "../SessionStates";

interface WebCertWarningProps {
  sessionId: string;
  certWarning: CertWarning;
  onProceed: () => void;
}

export default function WebCertWarning({ sessionId, certWarning, onProceed }: WebCertWarningProps) {
  return (
    <SessionPage sessionId={sessionId} className="absolute inset-0">
      <SessionPageTitle as="h2" tone="warning" icon="alertTriangle">
        Your connection is not private
      </SessionPageTitle>
      <p className="max-w-md text-body text-balance text-ink-secondary wrap-anywhere">
        The certificate for <span className="allow-select font-mono text-ink">{certWarning.url}</span> is not trusted.
      </p>
      <Card className="mt-5 w-full max-w-md text-left">
        <FactList>
          <Fact label="Error" mono>{certWarning.error}</Fact>
          <Fact label="Issuer">{certWarning.issuer}</Fact>
          <Fact label="Subject">{certWarning.subject}</Fact>
        </FactList>
      </Card>
      <p className="mt-5 text-body text-ink-secondary">Only go on if you trust this server.</p>
      <Button variant="danger" className="mt-3" onClick={onProceed}>
        Proceed anyway
      </Button>
      <p className="mt-5 max-w-md text-meta text-balance text-ink-muted">
        To always skip this warning, enable "Ignore certificate errors" in the entry settings.
      </p>
    </SessionPage>
  );
}
