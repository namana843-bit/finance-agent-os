import { useEffect, useState } from "react";
import DeskPage from "./app/desk/page";
import { ServerSettings } from "./components/ServerSettings";
import { getServerUrl, isNativeApp } from "./lib/server";

function currentHashRoute(): string {
  const raw = window.location.hash.replace(/^#/, "");
  const path = raw.split("?")[0];
  return path === "" ? "/desk" : path;
}

export function Root() {
  const [, setRoute] = useState(currentHashRoute);
  // The phone app has no bots of its own: until it knows which computer to talk to, it has nothing to show.
  const [connected, setConnected] = useState(() => !isNativeApp() || !!getServerUrl());

  useEffect(() => {
    const onChange = () => setRoute(currentHashRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  if (!connected) return <ServerSettings firstRun onDone={() => setConnected(true)} />;

  // Finance Bots is the whole app. Every route shows it.
  return <DeskPage />;
}

export default Root;
