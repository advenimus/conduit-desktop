import { AlertTriangleIcon } from "../../../lib/icons";
import { Button, Card } from "../../ui";

export interface CertError {
  url: string;
  error: string;
  issuer: string;
  subject: string;
}

interface WebCertWarningProps {
  certError: CertError;
  onProceed: () => void;
}

export default function WebCertWarning({ certError, onProceed }: WebCertWarningProps) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-editor">
      <div className="max-w-lg px-8 text-center">
        <AlertTriangleIcon size={24} className="mx-auto mb-3 text-warning" />
        <h2 className="mb-2 text-heading font-semibold text-ink">Your connection is not private</h2>
        <p className="mb-4 text-body text-ink-secondary">
          The certificate for <span className="font-mono text-ink">{certError.url}</span> is not trusted.
        </p>
        <Card className="mb-4 space-y-1 text-left font-mono text-meta text-ink-secondary">
          <div>
            <span className="text-ink-muted">Error:</span> {certError.error}
          </div>
          <div>
            <span className="text-ink-muted">Issuer:</span> {certError.issuer}
          </div>
          <div>
            <span className="text-ink-muted">Subject:</span> {certError.subject}
          </div>
        </Card>
        <p className="mb-4 text-meta text-ink-muted">Only go on if you trust this server.</p>
        <div className="flex justify-center gap-3">
          <Button variant="danger" onClick={onProceed}>
            Proceed anyway
          </Button>
        </div>
        <p className="mt-4 text-meta text-ink-muted">
          To always skip this warning, enable "Ignore certificate errors" in the entry settings.
        </p>
      </div>
    </div>
  );
}
