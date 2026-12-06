/**
 * Real-Time Server-Sent Events (SSE) Hub
 * Manages active SSE connections for admins and tabulators
 */

const clients = new Set();

/**
 * Register an SSE client connection
 */
function addClient(req, res, user) {
  // Set SSE HTTP headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no' // Disable proxy buffering
  });

  const clientInfo = {
    id: Date.now() + Math.random().toString(36).substr(2, 9),
    res,
    user: {
      id: user.id,
      role: user.role,
      username: user.username
    }
  };

  clients.add(clientInfo);

  // Send initial handshake
  res.write(`data: ${JSON.stringify({
    event: 'connected',
    message: 'Real-time tabulation connection established',
    timestamp: new Date().toISOString()
  })}\n\n`);

  // Keep-alive heartbeat every 20 seconds
  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch (_) {
      clearInterval(heartbeat);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(clientInfo);
  });
}

/**
 * Broadcast an event to all connected clients (or filter by role)
 */
function broadcast(eventName, payload, allowedRoles = ['admin', 'tabulator']) {
  const messageData = JSON.stringify({
    event: eventName,
    data: payload,
    timestamp: new Date().toISOString()
  });

  clients.forEach(client => {
    try {
      if (!allowedRoles || allowedRoles.includes(client.user.role)) {
        client.res.write(`data: ${messageData}\n\n`);
      }
    } catch (err) {
      console.error('Error sending SSE to client:', err.message);
      clients.delete(client);
    }
  });
}

/**
 * Get active connection count
 */
function getActiveConnectionsCount() {
  return clients.size;
}

module.exports = {
  addClient,
  broadcast,
  getActiveConnectionsCount
};
