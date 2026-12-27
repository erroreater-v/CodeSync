import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import authRoutes from "./routes/auth.js";
import authMiddleware from "./middleware/authMiddleware.js";
import Room from "./models/Room.js";
import Message from "./models/Message.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistPath = path.join(__dirname, "client", "dist");

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);
app.get("/api/protected", authMiddleware, (req, res) => {
    res.json({
        message: "You are authenticated!",
        user: req.user
    });
});
const server = createServer(app);

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

const io = new Server(server, {
    cors: {
        origin: process.env.CLIENT_URL || true,
        methods: ["GET", "POST"]
    }
});

// In-memory state for active rooms.
const roomCodes = new Map();
const savedRoomCodes = new Map();
const saveTimers = new Map();
const saveQueues = new Map();
const roomInitLocks = new Map();
const deletingRooms = new Set();

const CODE_MAX_LENGTH = 100_000;
const MESSAGE_MAX_LENGTH = 2_000;
const MESSAGE_RATE_WINDOW_MS = 10_000;
const MESSAGE_RATE_LIMIT = 10;
const CHAT_PAGE_SIZE = 50;
const CODE_SAVE_DEBOUNCE_MS = 1_000;
const SAVE_RETRY_ATTEMPTS = 3;

// Serve the built frontend if it exists.
if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));

    app.use((req, res, next) => {
        if (req.method !== "GET" || req.path.startsWith("/socket.io")) {
            return next();
        }

        res.sendFile(path.join(clientDistPath, "index.html"));
    });
}

app.get("/health", (req, res) => {
    res.json({
        status: "ok",
        database: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
    });
});

function isValidRoomId(roomId) {
    return (
        typeof roomId === "string" &&
        roomId.trim().length > 0 &&
        roomId.trim().length <= 64
    );
}

async function saveCodeToDB(roomId, code) {
    // No upsert: a late save must never recreate a deleted room.
    return Room.updateOne({ roomId }, { $set: { code } });
}

async function saveCodeWithRetry(roomId, code) {
    let lastError;

    for (let attempt = 1; attempt <= SAVE_RETRY_ATTEMPTS; attempt++) {
        try {
            await saveCodeToDB(roomId, code);
            savedRoomCodes.set(roomId, code);
            console.log(`Code saved for room "${roomId}"`);
            return;
        } catch (error) {
            lastError = error;

            console.error(
                `Save attempt ${attempt}/${SAVE_RETRY_ATTEMPTS} failed for room "${roomId}":`,
                error.message
            );

            if (attempt < SAVE_RETRY_ATTEMPTS) {
                const delayMs = 500 * (2 ** (attempt - 1));
                await new Promise(resolve => setTimeout(resolve, delayMs));
            }
        }
    }

    throw lastError;
}

// Serialize writes per room so an older save cannot finish after a newer save.
function queueCodeSave(roomId, code) {
    const previousSave = saveQueues.get(roomId) || Promise.resolve();

    const currentSave = previousSave
        .catch(() => {
            // A failed earlier save must not prevent a newer save from running.
        })
        .then(() => saveCodeWithRetry(roomId, code));

    saveQueues.set(roomId, currentSave);

    currentSave.finally(() => {
        if (saveQueues.get(roomId) === currentSave) {
            saveQueues.delete(roomId);
        }
    }).catch(() => {
        // The caller handles the failure; this prevents an unhandled
        // rejection from the promise returned by finally().
    });

    return currentSave;
}

// Creates the room if needed. The user who creates it becomes the owner.
async function getRoomCode(roomId, userId) {
    if (roomCodes.has(roomId)) {
        return roomCodes.get(roomId);
    }

    if (roomInitLocks.has(roomId)) {
        return roomInitLocks.get(roomId);
    }

    const initialization = (async () => {
        let room;

        try {
            room = await Room.findOneAndUpdate(
                { roomId },
                {
                    $setOnInsert: {
                        roomId,
                        code: "",
                        ownerId: userId
                    }
                },
                {
                    upsert: true,
                    new: true,
                    setDefaultsOnInsert: true
                }
            );
        } catch (error) {
            if (error.code === 11000) {
                room = await Room.findOne({ roomId });
            } else {
                throw error;
            }
        }

        if (!room) {
            throw new Error(`Could not initialize room "${roomId}"`);
        }

        if (!roomCodes.has(roomId)) {
            roomCodes.set(roomId, room.code ?? "");
            savedRoomCodes.set(roomId, room.code ?? "");
        }

        return roomCodes.get(roomId);
    })();

    roomInitLocks.set(roomId, initialization);

    try {
        return await initialization;
    } finally {
        if (roomInitLocks.get(roomId) === initialization) {
            roomInitLocks.delete(roomId);
        }
    }
}

async function isRoomOwner(roomId, userId) {
    return Boolean(await Room.exists({ roomId, ownerId: userId }));
}

async function deleteRoom(roomId) {
    deletingRooms.add(roomId);

    try {
        clearTimeout(saveTimers.get(roomId));
        saveTimers.delete(roomId);

        // Let in-progress database work finish before deleting.
        await Promise.allSettled([
            roomInitLocks.get(roomId),
            saveQueues.get(roomId)
        ]);

        await Message.deleteMany({ roomId });
        await Room.deleteOne({ roomId });

        roomCodes.delete(roomId);
        savedRoomCodes.delete(roomId);

        io.to(roomId).emit("room-deleted", roomId);

        // Includes sockets that are still in the middle of joining.
        for (const member of io.sockets.sockets.values()) {
            if (member.data.roomId === roomId) {
                member.leave(roomId);
                delete member.data.roomId;
                delete member.data.username;
            }
        }
    } finally {
        deletingRooms.delete(roomId);
    }
}

async function flushAndCleanupRoom(roomId) {
    if (deletingRooms.has(roomId)) return;

    const members = io.sockets.adapter.rooms.get(roomId);
    if (members && members.size > 0) return;

    const timer = saveTimers.get(roomId);

    if (timer) {
        clearTimeout(timer);
        saveTimers.delete(roomId);

        const latestCode = roomCodes.get(roomId);

        if (typeof latestCode === "string") {
            try {
                await queueCodeSave(roomId, latestCode);
            } catch (error) {
                console.error(`Final code save failed for "${roomId}":`, error.message);
            }
        }
    }

    // If an earlier debounced save failed, make one more save attempt
    // when the room becomes empty.
    const latestCodeBeforeWait = roomCodes.get(roomId);
    const persistedCodeBeforeWait = savedRoomCodes.get(roomId);

    if (
        typeof latestCodeBeforeWait === "string" &&
        latestCodeBeforeWait !== persistedCodeBeforeWait &&
        !saveQueues.has(roomId)
    ) {
        try {
            await queueCodeSave(roomId, latestCodeBeforeWait);
        } catch (error) {
            console.error(`Cleanup retry failed for "${roomId}":`, error.message);
        }
    }

    const pendingSave = saveQueues.get(roomId);

    if (pendingSave) {
        try {
            await pendingSave;
        } catch (error) {
            console.error(`Pending save failed for "${roomId}":`, error.message);
        }
    }

    const updatedMembers = io.sockets.adapter.rooms.get(roomId);
    const latestCode = roomCodes.get(roomId);
    const persistedCode = savedRoomCodes.get(roomId);

    // Keep the cache if anyone rejoined, a save is pending, or the latest
    // code could not be confirmed as persisted.
    if (
        (!updatedMembers || updatedMembers.size === 0) &&
        !saveTimers.has(roomId) &&
        !saveQueues.has(roomId) &&
        typeof latestCode === "string" &&
        latestCode === persistedCode
    ) {
        roomCodes.delete(roomId);
        savedRoomCodes.delete(roomId);
    }
}

function allowMessage(socket) {
    const now = Date.now();
    const timestamps = socket.data.messageTimestamps || [];

    const recentTimestamps = timestamps.filter(
        timestamp => now - timestamp < MESSAGE_RATE_WINDOW_MS
    );

    if (recentTimestamps.length >= MESSAGE_RATE_LIMIT) {
        socket.data.messageTimestamps = recentTimestamps;
        return false;
    }

    recentTimestamps.push(now);
    socket.data.messageTimestamps = recentTimestamps;

    return true;
}

function getRoomUsers(roomId) {
    const memberIds = io.sockets.adapter.rooms.get(roomId);
    const users = [];

    if (!memberIds) return users;

    for (const socketId of memberIds) {
        const userSocket = io.sockets.sockets.get(socketId);

        if (userSocket?.data.username) {
            users.push({
                id: socketId,
                username: userSocket.data.username
            });
        }
    }

    return users;
}

function updateRoomUsers(roomId) {
    io.to(roomId).emit("room-users", getRoomUsers(roomId));
}

async function getRoomMessages(roomId, before = null) {
    const query = { roomId };

    if (before) {
        if (!mongoose.isValidObjectId(before)) {
            throw new Error("Invalid message cursor");
        }

        query._id = { $lt: before };
    }

    const messages = await Message.find(query)
        .sort({ _id: -1 })
        .limit(CHAT_PAGE_SIZE)
        .lean();

    return messages.reverse();
}

io.use((socket, next) => {
    const token = socket.handshake.auth?.token;

    if (!token) {
        return next(new Error("Authentication required."));
    }

    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET);
        socket.data.user = { id: payload.id, username: payload.username };
        next();
    } catch {
        next(new Error("Invalid or expired token."));
    }
});

io.on("connection", socket => {
    console.log("User connected:", socket.id);

    socket.on("join-room", async data => {
        if (!data || typeof data !== "object") {
            socket.emit("error-message", "Invalid room.");
            return;
        }

        let { roomId } = data;
        const username = socket.data.user?.username;

        if (!isValidRoomId(roomId) || !username) {
            socket.emit("error-message", "Room ID must be 1–64 characters.");
            return;
        }

        roomId = roomId.trim();

        const previousRoomId = socket.data.roomId;

        if (previousRoomId) {
            socket.leave(previousRoomId);
            delete socket.data.roomId;
            delete socket.data.username;
            updateRoomUsers(previousRoomId);
            await flushAndCleanupRoom(previousRoomId);
        }

        if (deletingRooms.has(roomId)) {
            socket.emit("error-message", "This room is being deleted. Try again.");
            return;
        }

        socket.data.roomId = roomId;
        socket.data.username = username;

        try {
            const userId = socket.data.user.id;
            const code = await getRoomCode(roomId, userId);
            const messages = await getRoomMessages(roomId);
            const isOwner = await isRoomOwner(roomId, userId);

            // Do not complete a stale join if the socket switched rooms
            // (or the room was deleted) during the database requests.
            if (socket.data.roomId !== roomId || deletingRooms.has(roomId)) {
                return;
            }

            socket.join(roomId);

            socket.emit("room-joined", roomId);
            socket.emit("room-info", { roomId, isOwner });
            socket.emit("chat-history", messages);
            socket.emit("code-change", { roomId, code });

            updateRoomUsers(roomId);
            console.log(`${username} joined room "${roomId}"`);
        } catch (error) {
            console.error("Join room error:", error);

            if (socket.data.roomId === roomId) {
                socket.leave(roomId);
                delete socket.data.roomId;
                delete socket.data.username;
                updateRoomUsers(roomId);
            }

            socket.emit("error-message", "Unable to join room. Please try again.");
            await flushAndCleanupRoom(roomId);
        }
    });

    socket.on("delete-room", async () => {
        const roomId = socket.data.roomId;

        if (!roomId || !socket.rooms.has(roomId) || deletingRooms.has(roomId)) {
            return;
        }

        try {
            // Always check ownership on the server, never trust the client.
            if (!(await isRoomOwner(roomId, socket.data.user.id))) {
                socket.emit("error-message", "Only the room owner can delete this room.");
                return;
            }

            if (deletingRooms.has(roomId)) return;

            await deleteRoom(roomId);
            console.log(`Room "${roomId}" deleted by ${socket.data.user.username}`);
        } catch (error) {
            console.error("Delete room error:", error);
            socket.emit("error-message", "Could not delete the room. Please try again.");
        }
    });

    socket.on("code-change", payload => {
        const activeRoomId = socket.data.roomId;

        if (
            !activeRoomId ||
            deletingRooms.has(activeRoomId) ||
            !payload ||
            typeof payload !== "object"
        ) {
            return;
        }

        const { roomId, code } = payload;

        if (roomId !== activeRoomId) {
            console.warn("Rejected code update for a room the socket has not joined:", {
                socketId: socket.id,
                requestedRoom: roomId,
                activeRoom: activeRoomId
            });
            return;
        }

        if (typeof code !== "string" || code.length > CODE_MAX_LENGTH) {
            socket.emit("error-message", "Code is invalid or exceeds the maximum size.");
            return;
        }

        roomCodes.set(activeRoomId, code);

        socket.to(activeRoomId).emit("code-change", {
            roomId: activeRoomId,
            code
        });

        clearTimeout(saveTimers.get(activeRoomId));

        const timer = setTimeout(() => {
            saveTimers.delete(activeRoomId);

            const latestCode = roomCodes.get(activeRoomId);
            if (typeof latestCode !== "string") return;

            queueCodeSave(activeRoomId, latestCode).catch(error => {
                console.error(`Code save failed for "${activeRoomId}":`, error.message);
            });
        }, CODE_SAVE_DEBOUNCE_MS);

        saveTimers.set(activeRoomId, timer);
    });

    socket.on("message", async payload => {
        const roomId = socket.data.roomId;
        const username = socket.data.username;

        if (!roomId || !username || deletingRooms.has(roomId)) return;

        const rawMessage =
            typeof payload === "string" ? payload : payload?.message;

        if (typeof rawMessage !== "string") return;

        const message = rawMessage.trim();

        if (!message || message.length > MESSAGE_MAX_LENGTH) {
            return;
        }

        if (!allowMessage(socket)) {
            socket.emit(
                "error-message",
                "You are sending messages too quickly. Please wait a few seconds."
            );
            return;
        }

        try {
            const savedMessage = await Message.create({
                roomId,
                username,
                message
            });

            // The room may have been deleted while MongoDB was saving.
            if (deletingRooms.has(roomId) || !(await Room.exists({ roomId }))) {
                await Message.deleteOne({ _id: savedMessage._id });
                return;
            }

            // The user may have left while MongoDB was saving.
            if (socket.data.roomId !== roomId) {
                return;
            }

            io.to(roomId).emit("message", {
                _id: savedMessage._id,
                roomId: savedMessage.roomId,
                username: savedMessage.username,
                message: savedMessage.message,
                createdAt: savedMessage.createdAt
            });
        } catch (error) {
            console.error("Message save error:", error);
            socket.emit("error-message", "Message could not be saved. Please try again.");
        }
    });

    socket.on("load-older-messages", async payload => {
        const roomId = socket.data.roomId;
        const before = payload?.before;

        if (!roomId || typeof before !== "string") return;

        try {
            const messages = await getRoomMessages(roomId, before);

            if (socket.data.roomId === roomId) {
                socket.emit("older-messages", messages);
            }
        } catch (error) {
            console.error("Older messages loading error:", error);
            socket.emit("error-message", "Could not load older messages.");
        }
    });

    socket.on("leave-room", async () => {
        const roomId = socket.data.roomId;
        if (!roomId) return;

        socket.leave(roomId);
        delete socket.data.roomId;
        delete socket.data.username;

        updateRoomUsers(roomId);

        socket.emit("room-left");

        try {
            await flushAndCleanupRoom(roomId);

            // Update the room's last activity.
            await Room.updateOne(
                { roomId },
                { $set: { lastActiveAt: new Date() } }
            );
        } catch (error) {
            console.error("Leave room error:", error);
        }
    });

    socket.on("disconnect", async () => {
        const roomId = socket.data.roomId;

        if (roomId) {
            updateRoomUsers(roomId);
            await flushAndCleanupRoom(roomId);
        }

        console.log("User disconnected:", socket.id);
    });
});

async function startServer() {
    if (!MONGO_URI) {
        throw new Error("MONGO_URI is missing from your .env file.");
    }

    await mongoose.connect(MONGO_URI);
    console.log("MongoDB connected successfully");

    server.listen(PORT, () => {
        console.log(`Server is running on port ${PORT}`);
    });
}

startServer().catch(error => {
    console.error("Server startup failed:", error);
    process.exit(1);
});

async function shutdown(signal) {
    console.log(`${signal} received. Shutting down...`);

    for (const [roomId, timer] of saveTimers.entries()) {
        clearTimeout(timer);
        saveTimers.delete(roomId);

        const code = roomCodes.get(roomId);
        if (typeof code === "string") {
            try {
                await queueCodeSave(roomId, code);
            } catch (error) {
                console.error(`Shutdown save failed for "${roomId}":`, error.message);
            }
        }
    }

    await Promise.allSettled([...saveQueues.values()]);

    io.close(async () => {
        await mongoose.disconnect();
        process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));