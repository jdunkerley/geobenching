import { createContext, useContext, useState } from "react";

interface MockSession {
  signedIn: boolean;
  isAdmin: boolean;
  displayName: string;
  setSignedIn: (value: boolean) => void;
  setDisplayName: (value: string) => void;
}

const SessionContext = createContext<MockSession | null>(null);

/** Mockup only: fakes being signed in so every screen can be clicked through. */
export function MockSessionProvider({ children }: { children: React.ReactNode }) {
  const [signedIn, setSignedIn] = useState(true);
  const [displayName, setDisplayName] = useState("Ada");
  return (
    <SessionContext.Provider value={{ signedIn, isAdmin: true, displayName, setSignedIn, setDisplayName }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useMockSession(): MockSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error("MockSessionProvider is missing");
  return session;
}
