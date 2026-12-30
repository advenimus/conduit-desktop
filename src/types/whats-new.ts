export interface ReleaseHighlight {
  text: string;
  category?: 'feature' | 'improvement' | 'fix';
}

export interface ReleaseEntry {
  version: string;           // "0.9.7"
  betaVersions?: string[];   // Exact betas that share this entry before publication
  date: string;              // "2026-03-19"
  title: string;             // "Dynamic RDP Resize"
  summary: string;           // One-line for the version list sidebar
  highlights: ReleaseHighlight[];  // 3-6 bullet points
  hasMedia: boolean;         // Whether demo.gif (the dark capture) exists
  hasLightMedia?: boolean;   // Whether demo-light.gif (the light capture) exists
}

export interface ReleaseNotesManifest {
  schema_version: 1;
  releases: ReleaseEntry[];  // Newest first
}
