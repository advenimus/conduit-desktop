/**
 * How the agent could read back a secret typed into its own asset: from a command's output, a
 * terminal that may echo it, a screenshot of a remote screen, a page field that is not a password
 * field (or a page Conduit can't check), or a page the agent ran a script in.
 */
export type ShownReason = 'command' | 'terminal' | 'screen' | 'field' | 'page_script';
