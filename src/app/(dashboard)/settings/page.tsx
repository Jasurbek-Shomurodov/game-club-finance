import { SettingsPageClient } from './SettingsPageClient';

export default function SettingsPage() {
  // Only whether the payments bot can write: its token never leaves the server.
  return <SettingsPageClient botCanWrite={Boolean(process.env.TELEGRAM_PAYMENTS_BOT_TOKEN)} />;
}
