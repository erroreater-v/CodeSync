
import { io } from "socket.io-client";

export const socket = io(
    import.meta.env.VITE_SERVER_URL || undefined,
    {
        autoConnect: false
    }
);

// Connect only after successful login
export function connectSocket(token) {
    socket.auth = { token };
    socket.connect();
}

// Disconnect when user logs out
export function disconnectSocket() {
    socket.disconnect();
    socket.auth = {};
}
