import type { Metadata } from "next";
import { AiSettingsForm } from "@/components/ai-settings";
import { BrandSettingsForm } from "@/components/brand-settings";
import { DisconnectButton } from "@/components/connect-controls";
import { NotifySettingsForm } from "@/components/notify-settings";
import { TranscriptionSettingsForm } from "@/components/transcription-settings";
import { OwnerNav } from "@/components/owner-nav";
import { CLAUDE_MODELS, getAiSettings } from "@/lib/ai";
import { estimatePerHour, usageSummary } from "@/lib/ai-usage";
import { BRAND_FONTS, getBrand } from "@/lib/brand";
import { listDevices } from "@/lib/devices";
import { canSendMail } from "@/lib/email";
import { formatDate } from "@/lib/format";
import { requireOwnerPage } from "@/lib/page-context";
import { pendingEmail, signInEmails } from "@/lib/owner-email";
import { getNotifySettings } from "@/lib/settings";
import { getTranscriptionSettings } from "@/lib/transcribe";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings · Spool" };

/** Email, brand and connected devices, out of the way of the library. */
export default async function SettingsPage() {
  await requireOwnerPage();
  const [devices, notify, brand, ai, transcription] = await Promise.all([
    listDevices(),
    getNotifySettings(),
    getBrand(),
    getAiSettings(),
    getTranscriptionSettings(),
  ]);

  return (
    <main className="shell">
      <OwnerNav current="settings" />
      <div className="section-head">
        <h1>Settings</h1>
      </div>

      <section className="settings-row" id="notify" aria-labelledby="notify-h">
        <div className="settings-label">
          <h2 id="notify-h">Email me</h2>
          <p>Hear when people comment on or finish your videos. A new address needs a code sent to it first.</p>
        </div>
        <NotifySettingsForm
          value={{ ...notify, email: notify.email || signInEmails()[0] || "", pendingEmail: await pendingEmail() }}
          canSend={canSendMail()}
        />
      </section>

      <section className="settings-row" id="brand" aria-labelledby="brand-h">
        <div className="settings-label">
          <h2 id="brand-h">Brand</h2>
          <p>Your logo, colours and font on every share page, in place of Spool&apos;s.</p>
        </div>
        <BrandSettingsForm value={brand} fonts={BRAND_FONTS} />
      </section>

      <section className="settings-row" id="ai" aria-labelledby="ai-h">
        <div className="settings-label">
          <h2 id="ai-h">AI tagging</h2>
          <p>Use your own Claude, OpenAI, Grok or Gemini key to suggest tags from transcripts.</p>
        </div>
        <AiSettingsForm
          value={ai}
          claudeModels={CLAUDE_MODELS}
          estimates={Object.fromEntries(CLAUDE_MODELS.map((m) => [m, estimatePerHour(m) ?? 0]))}
          usage={await usageSummary(ai.provider === "anthropic" ? ai.model : undefined)}
        />
      </section>

      <section className="settings-row" id="transcripts" aria-labelledby="transcripts-h">
        <div className="settings-label">
          <h2 id="transcripts-h">Transcripts</h2>
          <p>An AssemblyAI or OpenAI key makes transcripts here for videos that arrive without one, such as browser recordings.</p>
        </div>
        <TranscriptionSettingsForm value={transcription} />
      </section>

      <section className="settings-row" id="connected" aria-labelledby="connected-h">
        <div className="settings-label">
          <h2 id="connected-h">Connected</h2>
          <p>Macs that upload here, and AI apps such as Claude using the MCP connector.</p>
        </div>
        {devices.length === 0 ? (
          <div className="panel empty">
            <p className="small">Nothing connected yet. In the Spool app, open Settings and press Connect.</p>
          </div>
        ) : (
          <ul className="panel devices">
            {devices.map((d) => (
              <li key={d.id}>
                <div>
                  <p className="device-name">{d.name}</p>
                  <p className="small muted num">
                    Connected {formatDate(d.createdAt)}
                    {d.lastUsedAt ? ` · last used ${formatDate(d.lastUsedAt)}` : ""}
                  </p>
                </div>
                <DisconnectButton id={d.id} name={d.name} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
