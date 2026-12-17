export declare function validateReleaseArtifacts(input: {
  projectDir: string;
  location?: 'dist' | 'published' | 'both';
}): Promise<{
  version: string;
  sha256: string;
}>;
