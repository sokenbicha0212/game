(() => {
  const state = {
    socket: null,
    userId: null,
    roomId: null,
    name: null,
    isHost: false,
    roundId: null,
    roundEndsAt: null,
    guessSent: false,
    participants: [],
    ballTimer: null,
  };

  const els = {
    joinCard: document.getElementById('join-card'),
    roomCard: document.getElementById('room-card'),
    roomLabel: document.getElementById('roomLabel'),
    playerLabel: document.getElementById('playerLabel'),
    participants: document.getElementById('participants'),
    startBtn: document.getElementById('startBtn'),
    duration: document.getElementById('duration'),
    hostNotice: document.getElementById('hostNotice'),
    hostOnly: document.getElementById('hostOnly'),
    roundStatus: document.getElementById('roundStatus'),
    guessArea: document.getElementById('guessArea'),
    guessInput: document.getElementById('guessInput'),
    guessBtn: document.getElementById('guessBtn'),
    message: document.getElementById('message'),
    resultSummary: document.getElementById('resultSummary'),
    leaderboard: document.getElementById('leaderboard'),
    leaderboardBody: document.querySelector('#leaderboard tbody'),
    ballArea: document.getElementById('ballArea'),
  };

  const wsUrl = window.location.origin.replace(/^http/, 'ws');

  function connectSocket() {
    state.socket = new WebSocket(wsUrl);
    state.socket.addEventListener('open', handleOpen);
    state.socket.addEventListener('message', handleMessage);
    state.socket.addEventListener('close', () => {
      showMessage('切断されました。リロードして再接続してください。', 'error');
    });
  }

  function send(type, payload = {}) {
    state.socket?.send(JSON.stringify({ type, ...payload }));
  }

  function handleOpen() {
    const roomId = document.getElementById('roomId').value.trim();
    const name = document.getElementById('playerName').value.trim();
    const isHost = document.getElementById('isHost').checked;
    send('join_room', { roomId, name, isHost });
  }

  function renderParticipants() {
    els.participants.innerHTML = '';
    state.participants.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.name}${p.isHost ? ' (ホスト)' : ''}`;
      els.participants.appendChild(li);
    });
  }

  function startCountdown() {
    stopCountdown();
    if (!state.roundEndsAt) return;
    const tick = () => {
      const remain = Math.max(0, state.roundEndsAt - Date.now());
      const seconds = Math.ceil(remain / 1000);
      els.roundStatus.textContent = `ラウンド進行中 残り ${seconds} 秒`;
      if (remain <= 0) {
        stopCountdown();
        els.roundStatus.textContent = '集計中...';
      }
    };
    state._countdown = setInterval(tick, 300);
    tick();
  }

  function stopCountdown() {
    if (state._countdown) {
      clearInterval(state._countdown);
      state._countdown = null;
    }
  }

  function resetRoundUI({ preserveStatus = false, hideBalls = true } = {}) {
    state.roundId = null;
    state.roundEndsAt = null;
    state.guessSent = false;
    els.guessInput.disabled = true;
    els.guessBtn.disabled = true;
    if (!preserveStatus) {
      els.roundStatus.textContent = '待機中...';
    }
    if (hideBalls) {
      toggleBalls(false);
    }
    stopBallMotion();
    stopCountdown();
  }

  function handleMessage(event) {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    const type = msg.type;

    if (type === 'error') {
      showMessage(msg.message || 'エラーが発生しました', 'error');
      return;
    }

    if (type === 'joined') {
      state.userId = msg.userId;
      state.roomId = msg.roomId;
      state.isHost = msg.isHost;
      state.name = document.getElementById('playerName').value.trim();
      state.participants = msg.participants || [];

      els.roomLabel.textContent = msg.roomId;
      els.playerLabel.textContent = `${state.name} (${state.userId})`;
      renderParticipants();
      els.joinCard.classList.add('hidden');
      els.roomCard.classList.remove('hidden');

      els.startBtn.disabled = !state.isHost;
      els.hostOnly.textContent = state.isHost
        ? 'あなたがホストです。開始してください。'
        : 'ホストがラウンドを開始するまでお待ちください。';
      els.hostNotice.textContent = state.isHost
        ? ''
        : 'ホストが不在の場合は一度入り直して「自分がホスト」にチェック。';

      if (msg.currentRound) {
        state.roundId = msg.currentRound.id;
        state.roundEndsAt = msg.currentRound.endsAt;
        state.guessSent = false;
        els.guessInput.disabled = false;
        els.guessBtn.disabled = false;
        startBallMotion(Number(msg.currentRound.ballCount) || 0);
        startCountdown();
      }
      return;
    }

    if (type === 'participants_updated') {
      state.participants = msg.participants || [];
      renderParticipants();
      return;
    }

    if (type === 'round_started') {
      state.roundId = msg.roundId;
      state.roundEndsAt = msg.endsAt;
      state.guessSent = false;
      els.guessInput.value = '';
      els.guessInput.disabled = false;
      els.guessBtn.disabled = false;
      els.message.textContent = '';
      els.leaderboard.classList.add('hidden');
      els.resultSummary.textContent = 'ラウンド進行中...';
      startBallMotion(Number(msg.ballCount) || 0);
      startCountdown();
      return;
    }

    if (type === 'guess_accepted') {
      state.guessSent = true;
      els.guessInput.disabled = true;
      els.guessBtn.disabled = true;
      showMessage(`送信済み: ${msg.value}`, 'success');
      return;
    }

    if (type === 'round_results') {
      stopCountdown();
      els.roundStatus.textContent = '結果発表';
      renderLeaderboard(msg.leaderboard || [], msg.answer);
      startBallMotion(Number(msg.answer) || 0);
      resetRoundUI({ preserveStatus: true, hideBalls: false });
      return;
    }
  }

  function renderLeaderboard(entries, answer) {
    els.leaderboardBody.innerHTML = '';
    entries.forEach((row) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${row.rank}</td>
        <td>${row.name}</td>
        <td>${row.value}</td>
        <td>${row.diff}</td>
      `;
      els.leaderboardBody.appendChild(tr);
    });
    els.resultSummary.textContent = `正解: ${answer} / 参加: ${entries.length}名`;
    els.leaderboard.classList.toggle('hidden', entries.length === 0);
  }

  function showMessage(text, kind = 'info') {
    els.message.textContent = text;
    els.message.className = `message ${kind}`;
  }

  function renderBalls(count = 6) {
    els.ballArea.innerHTML = '';
    const ballSize = 32;
    // 高さは実際の列数に合わせて確保する
    const colsForHeight = Math.max(1, Math.floor((els.ballArea.clientWidth || 320) / (ballSize + 12)));
    const rows = Math.max(1, Math.ceil(count / colsForHeight));
    const height = Math.max(160, rows * (ballSize + 20));
    els.ballArea.style.minHeight = `${height}px`;

    for (let i = 0; i < count; i += 1) {
      const div = document.createElement('div');
      div.className = 'ball';
      els.ballArea.appendChild(div);
    }
    positionBalls(true);
  }

  function toggleBalls(show) {
    els.ballArea.classList.toggle('hidden', !show);
  }

  function positionBalls(instant = false) {
    const container = els.ballArea;
    const ballSize = 32;
    const fallbackWidth =
      container.parentElement?.clientWidth ||
      container.getBoundingClientRect().width ||
      320;
    const width = container.clientWidth || fallbackWidth;
    const height = container.clientHeight || 200;
    const balls = Array.from(container.querySelectorAll('.ball'));
    const count = balls.length || 1;

    // 横方向に収まる最大列数を優先し、縦方向で調整する
    const desiredSize = ballSize + 12;
    const maxColsByWidth = Math.max(1, Math.floor(width / desiredSize));
    const cols = Math.min(count, Math.max(1, maxColsByWidth));
    const rows = Math.max(1, Math.ceil(count / cols));

    // 実サイズからセル幅・高さを再計算
    const radius = ballSize / 2;
    const cellW = Math.max(ballSize + 8, width / cols);
    const cellH = Math.max(ballSize + 8, height / rows);
    const jitterLimitX = Math.max(0, Math.min((cellW - ballSize) / 2 - 2, cellW * 0.18));
    const jitterLimitY = Math.max(0, Math.min((cellH - ballSize) / 2 - 2, cellH * 0.18));

    // セルの並びをシャッフルして規則性を崩す
    const slots = Array.from({ length: count }, (_, i) => i).sort(() => Math.random() - 0.5);

    balls.forEach((ball, idx) => {
      const slot = slots[idx] ?? idx;
      const row = Math.floor(slot / cols);
      const col = slot % cols;
      const baseX = col * cellW + (cellW - ballSize) / 2 + radius;
      const baseY = row * cellH + (cellH - ballSize) / 2 + radius;
      const jitterX = (Math.random() - 0.5) * 2 * jitterLimitX;
      const jitterY = (Math.random() - 0.5) * 2 * jitterLimitY;
      const x = Math.min(Math.max(radius, baseX + jitterX), Math.max(radius, width - radius));
      const y = Math.min(Math.max(radius, baseY + jitterY), Math.max(radius, height - radius));
      placeBall(ball, x - radius, y - radius, { instant });
    });
  }

  function placeBall(ball, x, y, { instant = false } = {}) {
    const scale = 0.9 + Math.random() * 0.18; // 0.9 - 1.08
    const opacity = 0.85 + Math.random() * 0.15; // 0.85 - 1.0
    const duration = instant ? 0 : 2200 + Math.random() * 800; // 2.2s - 3.0s
    const rotate = (Math.random() - 0.5) * 6; // -3deg to 3deg
    ball.style.transitionDuration = `${duration}ms`;
    ball.style.opacity = `${opacity}`;
    ball.style.transform = `translate(${x}px, ${y}px) scale(${scale}) rotate(${rotate}deg)`;
  }

  function startBallMotion(count) {
    stopBallMotion();
    toggleBalls(true);
    renderBalls(count);
    positionBalls(true);
    state.ballTimer = setInterval(() => positionBalls(false), 1800);
  }

  function stopBallMotion() {
    if (state.ballTimer) {
      clearInterval(state.ballTimer);
      state.ballTimer = null;
    }
  }

  // UI handlers
  document.getElementById('joinBtn').addEventListener('click', () => {
    const roomId = document.getElementById('roomId').value.trim();
    const name = document.getElementById('playerName').value.trim();
    if (!roomId || !name) {
      return showMessage('ルームIDと名前を入力してください', 'error');
    }
    connectSocket();
  });

  els.startBtn.addEventListener('click', () => {
    if (!state.isHost) return;
    const duration = Number(els.duration.value || 30);
    send('start_round', { duration });
  });

  els.guessBtn.addEventListener('click', () => {
    if (!state.roundId || state.guessSent) return;
    const value = Number(els.guessInput.value);
    send('submit_guess', { roundId: state.roundId, value });
  });
})();


