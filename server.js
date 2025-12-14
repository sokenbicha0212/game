const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const { nanoid } = require('nanoid');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 20;
const ANSWER_MIN = 70;
const ANSWER_MAX = 99;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const server = app.listen(PORT, () => {
  console.log(`Game server running on http://localhost:${PORT}`);
});

/**
 * room shape:
 * {
 *   id: string,
 *   participants: Map<userId, { id, name, isHost, ws, joinedAt }>,
 *   currentRound: {
 *     id,
 *     answer,
 *     startedAt,
 *     endsAt,
 *     guesses: Map<userId, { value, submittedAt }>,
 *     timeoutId
 *   }
 * }
 */
const rooms = new Map();

const wss = new WebSocketServer({ server });

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      id: roomId,
      participants: new Map(),
      currentRound: null,
    });
  }
  return rooms.get(roomId);
}

function send(ws, type, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcast(room, type, payload) {
  room.participants.forEach((p) => {
    if (p.ws?.readyState === p.ws.OPEN) {
      p.ws.send(JSON.stringify({ type, ...payload }));
    }
  });
}

function sanitizeParticipants(room) {
  return Array.from(room.participants.values()).map((p) => ({
    id: p.id,
    name: p.name,
    isHost: p.isHost,
  }));
}

function finalizeRound(room) {
  const round = room.currentRound;
  if (!round || round.finished) return;
  round.finished = true;

  const leaderboard = Array.from(round.guesses.entries())
    .map(([userId, guess]) => {
      const participant = room.participants.get(userId);
      const diff = Math.abs(guess.value - round.answer);
      return {
        userId,
        name: participant?.name || '離脱済み',
        value: guess.value,
        diff,
        submittedAt: guess.submittedAt,
      };
    })
    .sort((a, b) => {
      if (a.diff !== b.diff) return a.diff - b.diff;
      return a.submittedAt - b.submittedAt;
    })
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

  broadcast(room, 'round_results', {
    roundId: round.id,
    answer: round.answer,
    leaderboard,
  });

  room.currentRound = null;
}

wss.on('connection', (ws) => {
  let currentRoom = null;
  let userId = null;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (e) {
      return;
    }

    if (msg.type === 'join_room') {
      const { roomId, name, isHost = false } = msg;
      if (!roomId || !name) {
        return send(ws, 'error', { message: 'roomId と name は必須です' });
      }

      const room = getRoom(roomId);
      if (room.participants.size >= MAX_PLAYERS) {
        return send(ws, 'error', { message: '満員です (20名まで)' });
      }

      userId = nanoid(8);
      currentRoom = room;

      const alreadyHasHost = Array.from(room.participants.values()).some(
        (p) => p.isHost
      );

      const participant = {
        id: userId,
        name: name.trim().slice(0, 24) || 'ゲスト',
        isHost: isHost && !alreadyHasHost,
        ws,
        joinedAt: Date.now(),
      };

      room.participants.set(userId, participant);

      send(ws, 'joined', {
        userId,
        roomId: room.id,
        isHost: participant.isHost,
        participants: sanitizeParticipants(room),
        currentRound: room.currentRound
          ? {
              id: room.currentRound.id,
              endsAt: room.currentRound.endsAt,
              ballCount: room.currentRound.answer,
            }
          : null,
      });

      broadcast(room, 'participants_updated', {
        participants: sanitizeParticipants(room),
      });
      return;
    }

    if (!currentRoom || !userId) {
      return send(ws, 'error', { message: 'まずルームに参加してください' });
    }

    const me = currentRoom.participants.get(userId);
    if (!me) {
      return send(ws, 'error', { message: '参加者情報が見つかりません' });
    }

    if (msg.type === 'start_round') {
      if (!me.isHost) {
        return send(ws, 'error', { message: 'ホストのみ開始できます' });
      }
      if (currentRoom.currentRound) {
        return send(ws, 'error', { message: '進行中のラウンドがあります' });
      }

      const duration = Math.max(5, Math.min(120, Number(msg.duration || 30)));
      const roundId = nanoid(6);
      const answer =
        Math.floor(Math.random() * (ANSWER_MAX - ANSWER_MIN + 1)) + ANSWER_MIN;
      const endsAt = Date.now() + duration * 1000;

      const timeoutId = setTimeout(() => finalizeRound(currentRoom), duration * 1000);

      currentRoom.currentRound = {
        id: roundId,
        answer,
        startedAt: Date.now(),
        endsAt,
        guesses: new Map(),
        timeoutId,
      };

      broadcast(currentRoom, 'round_started', {
        roundId,
        endsAt,
        ballCount: answer,
      });
      return;
    }

    if (msg.type === 'submit_guess') {
      const round = currentRoom.currentRound;
      if (!round) {
        return send(ws, 'error', { message: '現在ラウンドはありません' });
      }
      if (msg.roundId !== round.id) {
        return send(ws, 'error', { message: 'このラウンドは終了しました' });
      }
      if (round.guesses.has(userId)) {
        return send(ws, 'error', { message: '送信済みです' });
      }

      const value = Number(msg.value);
      if (Number.isNaN(value) || value < ANSWER_MIN || value > ANSWER_MAX) {
        return send(ws, 'error', {
          message: `${ANSWER_MIN}〜${ANSWER_MAX} の整数を入力してください`,
        });
      }

      round.guesses.set(userId, { value, submittedAt: Date.now() });
      send(ws, 'guess_accepted', {
        roundId: round.id,
        value,
      });

      if (round.guesses.size === currentRoom.participants.size) {
        clearTimeout(round.timeoutId);
        finalizeRound(currentRoom);
      }
      return;
    }
  });

  ws.on('close', () => {
    if (currentRoom && userId && currentRoom.participants.has(userId)) {
      currentRoom.participants.delete(userId);
      broadcast(currentRoom, 'participants_updated', {
        participants: sanitizeParticipants(currentRoom),
      });
    }
  });
});

