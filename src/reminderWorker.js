// ==================== REMINDER WORKER ====================
// Polls due reminders from PostgreSQL and pings the user in Discord.

import { BOT_NAME, CHANNEL_LOG_ENABLED } from "./config.js";
import {
  getDueReminders,
  markReminderSent,
  logChannelMessage,
} from "./database.js";

const POLL_INTERVAL_MS = 15 * 1000;
let workerTimer = null;
let checkInFlight = false;

async function processDueReminders(client) {
  if (checkInFlight) return;
  checkInFlight = true;

  try {
    const dueList = await getDueReminders(20);
    if (!dueList.length) return;

    for (const rem of dueList) {
      try {
        const channel = await client.channels
          .fetch(rem.channel_id)
          .catch(() => null);

        if (channel && typeof channel.send === "function") {
          const text = `<@${rem.user_id}> ⏰ **Pengingat:** ${rem.message}`;
          const sentMsg = await channel.send(text).catch(() => null);

          if (sentMsg && CHANNEL_LOG_ENABLED && rem.guild_id) {
            logChannelMessage({
              guildId: rem.guild_id,
              channelId: rem.channel_id,
              messageId: sentMsg.id,
              authorId: client.user.id,
              authorName: BOT_NAME,
              isBot: true,
              content: text,
              createdAt: sentMsg.createdAt,
            }).catch(() => {});
          }
        }
      } catch (err) {
        console.error(`Gagal mengirim reminder #${rem.id}:`, err.message);
      } finally {
        // Tandai terkirim agar tidak terjadi loop pengiriman ulang jika channel sudah dihapus
        await markReminderSent(rem.id).catch(() => {});
      }
    }
  } catch (error) {
    console.error("Reminder worker polling error:", error.message);
  } finally {
    checkInFlight = false;
  }
}

export function startReminderWorker(client) {
  if (workerTimer) return;

  // Jalankan pengecekan pertama 5 detik setelah bot ready
  setTimeout(() => {
    processDueReminders(client).catch(() => {});
  }, 5000);

  workerTimer = setInterval(() => {
    processDueReminders(client).catch(() => {});
  }, POLL_INTERVAL_MS);
}

export function stopReminderWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}