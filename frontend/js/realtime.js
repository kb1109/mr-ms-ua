/**
 * Real-Time SSE Client Hub with Serverless Polling Fallback
 */

class RealTimeManager {
  constructor() {
    this.eventSource = null;
    this.listeners = new Map();
    this.isConnected = false;
    this.reconnectTimeout = null;
    this.pollInterval = null;
  }

  connect() {
    const token = API.getToken();
    if (!token) return;

    if (this.eventSource) {
      this.eventSource.close();
    }

    const url = `/api/realtime/stream?token=${encodeURIComponent(token)}`;
    this.eventSource = new EventSource(url);

    this.eventSource.onopen = () => {
      this.isConnected = true;
      this.stopPollingFallback();
      this.updateIndicator(true);
      console.log('⚡ Connected to real-time tabulation stream');
    };

    this.eventSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.event) {
          this.trigger(payload.event, payload.data);
        }
      } catch (err) {
        // Ignored heartbeats or unparsed messages
      }
    };

    this.eventSource.onerror = () => {
      this.isConnected = false;
      this.eventSource.close();
      this.startPollingFallback();
      this.updateIndicator(false);

      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = setTimeout(() => {
        this.connect();
      }, 15000);
    };
  }

  startPollingFallback() {
    if (this.pollInterval) return;
    this.pollInterval = setInterval(() => {
      this.trigger('poll_refresh', { timestamp: new Date().toISOString() });
    }, 5000);
  }

  stopPollingFallback() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  on(eventName, callback) {
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName).push(callback);
  }

  trigger(eventName, data) {
    if (this.listeners.has(eventName)) {
      this.listeners.get(eventName).forEach(cb => {
        try { cb(data); } catch (e) { console.error('Listener error:', e); }
      });
    }
  }

  updateIndicator(connected) {
    const indicator = document.getElementById('realtime-indicator');
    if (indicator) {
      if (connected) {
        indicator.innerHTML = `
          <span class="live-indicator">
            <span class="pulse-dot"></span>
            LIVE TABULATION
          </span>
          <span id="last-updated-ts" style="font-size:0.75rem; color:var(--color-text-muted); margin-left:0.5rem;">
            Updated: ${new Date().toLocaleTimeString()}
          </span>
        `;
      } else {
        indicator.innerHTML = `
          <span class="live-indicator" style="background:rgba(242,185,59,0.16); color:var(--color-gold);">
            <span class="pulse-dot"></span>
            AUTO-SYNC (5s)
          </span>
          <span id="last-updated-ts" style="font-size:0.75rem; color:var(--color-text-muted); margin-left:0.5rem;">
            Syncing...
          </span>
        `;
      }
    }
  }

  disconnect() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.stopPollingFallback();
    clearTimeout(this.reconnectTimeout);
  }
}

const RealTime = new RealTimeManager();
