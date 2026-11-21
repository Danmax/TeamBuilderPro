const TEAM_BUILDER_SOCKET_CORE = typeof window !== 'undefined' ? window : globalThis;

TEAM_BUILDER_SOCKET_CORE.socketEmitAck = function socketEmitAck(eventName, payload, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    if (!socketClient || !socketClient.connected) {
      reject(new Error('Socket unavailable'));
      return;
    }
    const timeout = setTimeout(() => reject(new Error('Socket timeout')), timeoutMs);
    socketClient.emit(eventName, payload, response => {
      clearTimeout(timeout);
      if (!response || response.ok === false) {
        reject(Object.assign(new Error(response?.error || `Socket ${eventName} failed`), { code: response?.code }));
        return;
      }
      resolve(response);
    });
  });
};

TEAM_BUILDER_SOCKET_CORE.waitForSocketConnection = function waitForSocketConnection(timeoutMs = 1200) {
  return new Promise(resolve => {
    if (!socketClient) {
      resolve(false);
      return;
    }
    if (socketClient.connected) {
      resolve(true);
      return;
    }
    const done = connected => {
      clearTimeout(timer);
      socketClient.off('connect', onConnect);
      resolve(connected);
    };
    const onConnect = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    socketClient.on('connect', onConnect);
  });
};

TEAM_BUILDER_SOCKET_CORE.getSocketClient = async function getSocketClient() {
  if (!isSocketConfigured()) return null;
  if (!socketClient) {
    socketClient = TEAM_BUILDER_SOCKET_CORE.io(SOCKET_SERVER_URL, {
      path: '/socket.io/',
      transports: ['polling', 'websocket'],
      upgrade: true,
      rememberUpgrade: false,
      tryAllTransports: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000
    });
    socketClient.on('connect', () => {
      if (APP.roomCode) void subscribeToCurrentRoom();
    });
    socketClient.on('disconnect', () => {
      roomRealtimeEnabled = false;
      APP.connectionStatus = 'reconnecting';
      APP.voice.connected = false;
      APP.voice.joining = false;
      APP.voice.isTransmitting = false;
      syncVoiceTrackEnabled();
      render();
    });
    socketClient.on('connect_error', () => {
      roomRealtimeEnabled = false;
    });
  }
  if (!socketRealtimeBound) {
    socketClient.on('shared:update', payload => {
      const key = payload?.key;
      const value = payload?.value;
      if (!key || key !== socketRoomKey || !APP.roomCode) return;
      const room = normalizeRoom(safeParseJson(value));
      if (!room) {
        exitUnavailableRoom(payload.reason === 'access_changed' ? 'This room is now private. Use a valid invite link to rejoin.' : 'This room has been removed.');
        return;
      }
      if (APP.room?.code === room.code && Number(room.revision) < Number(APP.room.revision || 0)) return;
      APP.room = room;
      void maybeClaimSpinWheelWinnerXp();
      roomRealtimeEnabled = true;
      APP.connectionStatus = 'connected';
      void syncVoiceFeatureState();
      render();
    });
    socketRealtimeBound = true;
  }
  if (!voiceClientBound) {
    socketClient.on('voice:state', payload => {
      syncVoiceStateFromServer(payload);
    });
    socketClient.on('voice:signal', payload => {
      void handleIncomingVoiceSignal(payload);
    });
    voiceClientBound = true;
  }
  return socketClient;
};

TEAM_BUILDER_SOCKET_CORE.subscribeToCurrentRoom = async function subscribeToCurrentRoom() {
  const code = APP.roomCode;
  if (!code || !socketClient?.connected) return false;
  const key = `room:${code}`;
  socketRoomKey = key;
  roomRealtimeEnabled = false;
  APP.connectionStatus = 'reconnecting';
  try {
    const response = await socketEmitAck('room:subscribe', {
      key,
      authToken: getRoomAccessTokenForKey(key, APP.roomAccessToken || ''),
      ...getSharedActorPayload(key)
    }, 5000);
    if (APP.roomCode !== code || socketRoomKey !== key || !socketClient.connected) return false;
    const room = normalizeRoom(safeParseJson(response.value));
    if (!room) { exitUnavailableRoom('This room has been removed.'); return false; }
    if (!APP.room || Number(room.revision) >= Number(APP.room.revision || 0)) APP.room = room;
    roomRealtimeEnabled = true;
    APP.connectionStatus = 'connected';
    roomMissingPollCount = 0;
    void syncVoiceFeatureState();
    render();
    return true;
  } catch (error) {
    if (APP.roomCode === code && error.code === 'ROOM_UNAVAILABLE') exitUnavailableRoom('This room is unavailable or access has changed.');
    return false;
  }
};
