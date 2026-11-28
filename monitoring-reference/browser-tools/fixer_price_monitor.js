// Sanitized Product V0.5 source reference. The historical worker entry point is disabled.
'use strict';

const fs = require('fs').promises;
const path = require('path');
const fsSync = require('fs');
const LOCK_PATH = path.join(__dirname, '..', 'alerts', '.fixer-monitor.lock');
const LOCK_MAX_AGE_MS = 5 * 60 * 1000;
function acquireLock() {
  try {
    fsSync.writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, ts: Date.now() }), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
      const data = JSON.parse(fsSync.readFileSync(LOCK_PATH, 'utf8'));
      const age = Date.now() - (data.ts || 0);
      if (age > LOCK_MAX_AGE_MS) { fsSync.writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, ts: Date.now() })); return true; }
      try { process.kill(data.pid, 0); return false; }
      catch (_) { fsSync.writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, ts: Date.now() })); return true; }
    } catch (_) { return false; }
  }
}
function releaseLock() { try { fsSync.unlinkSync(LOCK_PATH); } catch (_) {} }


const ALERTS_PATH = path.join(__dirname, '..', 'alerts', 'price_alerts.json');

function parsePriceStr(str) {
  // Turkish thousands+decimal: "6.645,07" → 6645.07
  const trM = str.match(/(\d{1,3}(?:\.\d{3})+),(\d+)/);
  if (trM) {
    const int = trM[1].replace(/\./g, '');
    const n = parseFloat(`${int}.${trM[2]}`);
    return isNaN(n) ? null : n;
  }
  // Turkish decimal only: "6645,07" → 6645.07
  const commaM = str.match(/(\d+),(\d{1,2})(?:\s|$)/);
  if (commaM) {
    const n = parseFloat(`${commaM[1]}.${commaM[2]}`);
    return isNaN(n) ? null : n;
  }
  // Standard float or integer
  const stdM = str.match(/\d+(?:\.\d+)?/);
  if (!stdM) return null;
  const n = parseFloat(stdM[0]);
  return isNaN(n) ? null : n;
}

function parsePrice(value) {
  if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) {
      const n = parsePriceStr(String(v));
      if (n !== null && n > 0) return n;
    }
    return null;
  }
  return parsePriceStr(String(value));
}

async function getBotToken() {
  return null;
}

async function sendTelegramMessage() {
  throw new Error('External delivery is disabled in the R1 source reference.');
}

function runAgent() {
  throw new Error('Browser and model execution are disabled in the R1 source reference.');
}

function conditionText(condition, threshold) {
  if (condition === 'lt') return threshold + ' altına düşerse';
  if (condition === 'gt') return threshold + ' üstüne çıkarsa';
  if (condition === 'eq') return '~' + threshold + ' olursa';
  return condition + ' ' + threshold;
}

function evaluateCondition(price, condition, threshold) {
  if (condition === 'lt') return price < threshold;
  if (condition === 'gt') return price > threshold;
  if (condition === 'eq') return Math.abs(price - threshold) < threshold * 0.01;
  return false;
}

async function readAlerts() {
  const content = await fs.readFile(ALERTS_PATH, 'utf8');
  return JSON.parse(content);
}

async function writeAlerts(data) {
  const tmp = ALERTS_PATH + '.' + Date.now() + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, ALERTS_PATH);
}

async function main() {
  if (!acquireLock()) {
    process.stdout.write(JSON.stringify({ checked: 0, alerted: 0, errors: [], skipped: 'lock_busy' }) + '\n');
    return;
  }
  process.on('exit', releaseLock);
  process.on('SIGTERM', () => { releaseLock(); process.exit(0); });
  process.on('SIGINT', () => { releaseLock(); process.exit(0); });
  const args = process.argv.slice(2);
  const alertIdArg = args.find(function(a) { return a.startsWith('--alert-id='); });
  const filterAlertId = alertIdArg ? alertIdArg.replace('--alert-id=', '') : null;
  const summary = { checked: 0, alerted: 0, errors: [] };

  let alertsData;
  try {
    alertsData = await readAlerts();
  } catch (e) {
    summary.errors.push('Alerts dosyasi okunamadi: ' + e.message);
    process.stdout.write(JSON.stringify(summary) + '\n');
    return;
  }

  const alerts = Array.isArray(alertsData.alerts) ? alertsData.alerts : [];
  const active = alerts.filter(function(a) {
    return a.status === 'active' && (!filterAlertId || a.id === filterAlertId);
  });

  const botToken = await getBotToken();
  if (!botToken) summary.errors.push('TELEGRAM_BOT_TOKEN bulunamadi');

  for (let i = 0; i < active.length; i++) {
    const alert = active[i];
    summary.checked++;
    const now = new Date().toISOString();
    try {
      const agentResult = await runAgent(alert.url, alert.agent_task);
      if (!agentResult.success) {
        summary.errors.push('Alert ' + alert.id + ': Agent basarisiz - ' + (agentResult.error || 'bilinmeyen hata'));
        continue;
      }

      const price = parsePrice(agentResult.result);
      if (price === null || price <= 0) {
        summary.errors.push('Alert ' + alert.id + ': Fiyat parse edilemedi - ' + JSON.stringify(agentResult.result).slice(0, 100));
        continue;
      }

      alert.last_price = price;
      alert.last_checked = now;

      const condMet = evaluateCondition(price, alert.condition, alert.threshold);

      if (condMet && alert.alert_sent === false) {
        if (botToken && alert.chat_id) {
          const msg = '🔔 Fiyat Alarmı!\n📊 ' + alert.label +
            '\n💰 Güncel: ' + price +
            ' \n🎯 Hedef: ' + conditionText(alert.condition, alert.threshold) +
            '\n🌐 ' + alert.url;
          try {
            await sendTelegramMessage(botToken, alert.chat_id, msg);
            alert.alert_sent = true;
            alert.alert_sent_at = now;
            summary.alerted++;
          } catch (e) {
            summary.errors.push('Alert ' + alert.id + ': Telegram gonderilemedi - ' + e.message);
          }
        } else {
          summary.errors.push('Alert ' + alert.id + ': chat_id veya bot token eksik');
        }
      } else if (!condMet) {
        alert.alert_sent = false;
      }
    } catch (e) {
      summary.errors.push('Alert ' + alert.id + ': ' + e.message);
    }
  }

  try {
    await writeAlerts(alertsData);
  } catch (e) {
    summary.errors.push('Alerts dosyasi yazilamadi: ' + e.message);
  }

  process.stdout.write(JSON.stringify(summary) + '\n');
}

