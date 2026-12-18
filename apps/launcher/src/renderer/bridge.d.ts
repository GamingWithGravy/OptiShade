export type LauncherEnvironment = Readonly<{
  appName: 'OptiShade';
  appVersion: string;
  mode: 'local-testing';
  network: 'disabled';
  dataRoot: string;
}>;

export type LibraryGame = Readonly<{
  id: string;
  installKey: string;
  name: string;
  store: 'steam' | 'xbox' | 'epic' | 'gog' | 'manual';
  installDir: string;
  exePath: string | null;
  exeSource: 'known' | 'store' | 'verified' | 'user' | 'none';
  exeConfirmed: boolean;
  exeCandidates: string[];
  knownGameId: string | null;
  support: 'primary' | 'experimental' | 'general';
  bitness: 32 | 64 | null;
  api: { primary: string; label: string; candidates: string[]; confidence: string; source: string } | null;
  loaders: { slots: Array<{ file: string; owner: string; size: number }>; companions: Array<{ file: string; owner: string }> };
  inspectError: string | null;
}>;

export type LibraryResult = Readonly<{
  ok: boolean;
  error?: string;
  library: { scannedAt: string | null; games: LibraryGame[]; storeErrors: Record<string, string> };
}>;

export type OptiShadeBridge = Readonly<{
  getEnvironment(): Promise<LauncherEnvironment>;
  getDemoSnapshot(): Promise<unknown>;
  previewComponentOperation(payload: unknown): Promise<unknown>;
  confirmComponentOperation(payload: unknown): Promise<unknown>;
  cancelComponentOperation(payload: unknown): Promise<unknown>;
  verifyComponentIntegrity(payload: unknown): Promise<unknown>;
  inspectCorePackage(): Promise<unknown>;
  getCorePackageFixture(): Promise<unknown>;
  stageCorePackage(payload: unknown): Promise<unknown>;
  selectGameFolder(): Promise<unknown>;
  inspectSelectedGameFolder(): Promise<unknown>;
  clearGameFolderSelection(): Promise<unknown>;
  runTroubleshooter(payload: unknown): Promise<unknown>;
  createReportId(payload: unknown): Promise<unknown>;
  resetDemoSystems(): Promise<unknown>;
  getLibrary(): Promise<LibraryResult>;
  scanLibrary(): Promise<LibraryResult>;
  addGame(): Promise<LibraryResult>;
  chooseGameExecutable(installKey: string): Promise<LibraryResult>;
  hideGame(gameId: string): Promise<LibraryResult>;
}>;

declare global {
  interface Window {
    optishadeBridge: OptiShadeBridge;
  }
}
