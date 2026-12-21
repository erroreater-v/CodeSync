import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistPath = path.join(__dirname, "client", "dist");

import Room from "./models/Room.js";
import Message from "./models/Message.js";

const roomCodes = new Map(); // Fast in-memory cache for active rooms
const saveTimers = new Map(); // Debounce timers for MongoDB code saves

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 3000;
const io = new Server(server);

// Serve static frontend files from ./public
if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));

    app.use((req, res, next) => {
        if (req.method !== "GET" || req.path.startsWith("/socket.io")) {
            return next();
        }
        res.sendFile(path.join(clientDistPath, "index.html"));
    });
}

// Persist the latest code for a room in MongoDB
async function saveCodeToDB(roomId, code) {
    try {
        await Room.updateOne(
            { roomId },
            {
                $set: { code },
                $setOnInsert: { roomId }
            },
            { upsert: true }
        );
    } catch (error) {
        console.error("Code update error:", error);
    }
}

// Flush pending debounced save and clear memory when a room becomes empty
async function flushAndCleanupRoom(roomId) {
    const members = io.sockets.adapter.rooms.get(roomId);
    if (members && members.size > 0) return;

    if (saveTimers.has(roomId)) {
        clearTimeout(saveTimers.get(roomId));
        saveTimers.delete(roomId);

        const code = roomCodes.get(roomId);
        if (typeof code === "string") {
            await saveCodeToDB(roomId, code);
        }
    }

    // Re-check in case someone joined while the save was running
    const updatedMembers = io.sockets.adapter.rooms.get(roomId);
    if ((!updatedMembers || updatedMembers.size === 0) && !saveTimers.has(roomId)) {
        roomCodes.delete(roomId);
    }
}

function getRoomUsers(roomId) {
    const members = io.sockets.adapter.rooms.get(roomId);
    const users = [];

    if (!members) return users;

    for (const id of members) {
        const userSocket = io.sockets.sockets.get(id);
        if (userSocket) {
            users.push({
                id: id,
                username: userSocket.data.username
            });
        }
    }

    return users;
}

function updateRoomUsers(roomId) {
    const users = getRoomUsers(roomId);
    io.to(roomId).emit("room-users", users);
}

io.on("connection", (socket) => {
    console.log("User connected:", socket.id);

    // JOIN ROOM
    socket.on("join-room", async (data) => {
        if (!data) return;

        let { roomId, username } = data;
        if (
            typeof roomId !== "string" ||
            typeof username !== "string" ||
            !roomId.trim() ||
            !username.trim()
        ) {
            socket.emit("error-message", "Invalid room or username");
            return;
        }

        roomId = roomId.trim();
        username = username.trim();

        const oldRoom = socket.data.roomId;
        if (oldRoom) {
            socket.leave(oldRoom);
            updateRoomUsers(oldRoom);
            await flushAndCleanupRoom(oldRoom);
        }

        // Join first so the room stays marked active while loading from DB
        socket.join(roomId);
        socket.data.roomId = roomId;
        socket.data.username = username;

        try {
            let room = await Room.findOne({ roomId });
            if (!room) {
                try {
                    room = await Room.create({ roomId, code: "" });
                } catch (err) {
                    // Handle two users creating the same room simultaneously
                    if (err.code === 11000) {
                        room = await Room.findOne({ roomId });
                    } else {
                        throw err;
                    }
                }
            }

            // Use live cached code if someone is actively editing, otherwise DB code
            const code = roomCodes.has(roomId) ? roomCodes.get(roomId) : room.code;
            roomCodes.set(roomId, code);

            // Fetch latest 100 messages (newest first for limit, then reverse to oldest first)
            const messages = await Message.find({ roomId })
                .sort({ createdAt: -1 })
                .limit(100)
                .lean();

            socket.emit("code-change", code);
            socket.emit("chat-history", messages.reverse());
            socket.emit("room-joined", roomId);

            updateRoomUsers(roomId);
            console.log(`${username} joined ${roomId}`);
        } catch (error) {
            console.error("Join room error:", error);
            socket.leave(roomId);
            delete socket.data.roomId;
            delete socket.data.username;
            socket.emit("error-message", "Unable to join room");
        }
    });

    // CHAT MESSAGE
    socket.on("message", async (msg) => {
        try {
            const roomId = socket.data.roomId;
            const username = socket.data.username;

            if (!roomId || !username) return;

            const rawMessage = typeof msg === "string" ? msg : msg?.message;
            if (typeof rawMessage !== "string") return;

            const trimmedMessage = rawMessage.trim();
            if (!trimmedMessage || trimmedMessage.length > 2000) return;

            const savedMessage = await Message.create({
                roomId,
                username,
                message: trimmedMessage
            });

            io.to(roomId).emit("message", {
                _id: savedMessage._id,
                roomId,
                username,
                message: savedMessage.message,
                createdAt: savedMessage.createdAt
            });
        } catch (error) {
            console.error("Message error:", error);
        }
    });

    // LEAVE ROOM
    socket.on("leave-room", async () => {
        const roomId = socket.data.roomId;
        if (!roomId) return;

        socket.leave(roomId);

        delete socket.data.roomId;
        delete socket.data.username;

        updateRoomUsers(roomId);
        socket.emit("room-left");

        await flushAndCleanupRoom(roomId);
    });

    // CODE SYNCHRONIZATION
    socket.on("code-change", (code) => {
        const roomId = socket.data.roomId;
        if (!roomId || typeof code !== "string" || code.length > 100000) return;

        // 1. Update cache and broadcast immediately
        roomCodes.set(roomId, code);
        socket.to(roomId).emit("code-change", code);

        // 2. Debounce MongoDB save (runs 1 second after typing pauses)
        if (saveTimers.has(roomId)) {
            clearTimeout(saveTimers.get(roomId));
        }

        const timer = setTimeout(async () => {
            saveTimers.delete(roomId);
            await saveCodeToDB(roomId, code);
        }, 1000);

        saveTimers.set(roomId, timer);
    });

    // DISCONNECT
    socket.on("disconnect", async () => {
        const roomId = socket.data.roomId;

        if (roomId) {
            updateRoomUsers(roomId);
            await flushAndCleanupRoom(roomId);
        }

        console.log("User disconnected:", socket.id);
    });
});

// Connect to MongoDB first, then start accepting requests
mongoose
    .connect(process.env.MONGO_URI)
    .then(() => {
        console.log("MongoDB connected successfully");
        server.listen(PORT, () => {
            console.log(`Server is running on port: ${PORT}`);
        });
    })
    .catch((error) => {
        console.error("MongoDB connection failed:", error);
        process.exit(1);
    });