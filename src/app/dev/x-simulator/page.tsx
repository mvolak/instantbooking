import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readXChannelConfig } from "@/channels/x/config";
import { XSimulator } from "@/components/dev/XSimulator";

export const metadata: Metadata = {
  title: "X simulator — Motion Studio (development)",
  robots: { index: false, follow: false },
};

/** Development-only X conversation simulator (X_CHANNEL_MODE=simulator). */
export default function XSimulatorPage() {
  const x = readXChannelConfig();
  if (!x.ok || x.config.mode !== "simulator") notFound();
  return <XSimulator />;
}
