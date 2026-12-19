import express from'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
const roomCodes = new Map();
const roomMessages = new Map();

const app=express();//Express application and HTTP routes
const server=createServer(app);//Underlying HTTP server
const PORT=3000;
const io = new Server(server);//Manages all Socket.IO connections



io.on("connection", (socket) => {
    console.log("User connected:", socket.id);
   
  socket.on("message", (msg) => {
    const roomId = socket.data.roomId;

    if (!roomId) return;

    if (!msg || typeof msg.message !== "string") return;

    if (!msg.message.trim()) return;

    const data = {
        username: socket.data.username,
        message: msg.message.trim()
    };
    if (!roomMessages.has(roomId)) {
    roomMessages.set(roomId, []);
}

roomMessages.get(roomId).push(data);
const messages = roomMessages.get(roomId);

if (messages.length > 100) {
    messages.shift();
}

    io.to(roomId).emit("message", data);
});
  socket.on("join-room", (data) => {
    if (!data) return;

    const { roomId, username } = data;

    if (typeof roomId !== "string" || !roomId.trim()) return;
    if (typeof username !== "string" || !username.trim()) return;

    const oldRoom = socket.data.roomId;

    if (oldRoom) {
        socket.leave(oldRoom);
        updateRoomUsers(oldRoom);
    }

    socket.join(roomId);

    socket.data.roomId = roomId;
    socket.data.username = username;
    const code = roomCodes.get(roomId) ?? "";

    socket.emit("code-change", code);
    const history = roomMessages.get(roomId) ?? [];

socket.emit("chat-history", history);

    socket.emit("room-joined", roomId);

    updateRoomUsers(roomId);
});
socket.on("leave-room", () => {

    const roomId = socket.data.roomId;

    if (!roomId) return;

    socket.leave(roomId);

    delete socket.data.roomId;
    delete socket.data.username;

    updateRoomUsers(roomId);

    socket.emit("room-left");
});

socket.on("code-change", (code) => {

    const roomId = socket.data.roomId;

    if (!roomId) return;


    if (typeof code !== "string") return;

    roomCodes.set(roomId,code);

    socket.to(roomId).emit("code-change", code);

});

socket.on("disconnect", () => {
    const roomId = socket.data.roomId;

    if (roomId) {
        updateRoomUsers(roomId);
    }

    console.log("User disconnected:", socket.id);
});
});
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



app.use(express.static("public"));
//This middleware allows Express to serve files from your public folder, including index.html.

server.listen(PORT,()=>{
    console.log(`server is running on port: ${PORT}`)
});