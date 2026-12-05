import { useEffect, useState } from "react";
import DeskPage from "./app/desk/page";

function currentHashRoute(): string {
  const raw = window.location.hash.replace(/^#/, "");
  const path = raw.split("?")[0];
  return path === "" ? "/desk" : path;
}

export function Root() {
  const [, setRoute] = useState(currentHashRoute);

  useEffect(() => {
    const onChange = () => setRoute(currentHashRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  // Finance Bots is the whole app. Every route shows it.
  return <DeskPage />;
}

export default Root;
