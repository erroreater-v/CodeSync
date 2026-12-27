import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "./socket";
import Editor, { loader } from "@monaco-editor/react";
import "./App.css";

loader.config({
    paths: {
        vs: "https://cdn.jsdelivr.net/npm/monaco-editor@0.50.0/min/vs"
    }
});

const CHAT_PAGE_SIZE = 50;

function mergeMessages(existing, incoming) {
    const byId = new Map();

    for (const message of [...existing, ...incoming]) {
        if (message?._id) {
            byId.set(String(message._id), message);
        }
    }

    return [...byId.values()].sort((a, b) => {
        const timeA = new Date(a.createdAt).getTime();
        const timeB = new Date(b.createdAt).getTime();

        if (timeA !== timeB) return timeA - timeB;
        return String(a._id).localeCompare(String(b._id));
    });
}

function loadStoredAuth() {
    try {
        const token = localStorage.getItem("codesync_token");
        const rawUser = localStorage.getItem("codesync_user");
        const user = rawUser ? JSON.parse(rawUser) : null;
        if (token && user?.username) {
            return { token, user };
        }
    } catch {
        // Ignore corrupted storage
    }
    return { token: "", user: null };
}

function App() {
    const initialAuth = loadStoredAuth();

    const [token, setToken] = useState(initialAuth.token);
    const [user, setUser] = useState(initialAuth.user);
    const [authMode, setAuthMode] = useState("login"); // "login" | "register"
    const [authUsername, setAuthUsername] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [authLoading, setAuthLoading] = useState(false);
    const [otp, setOtp] = useState("");
    const [otpSent, setOtpSent] = useState(false);
    const [code, setCode] = useState("");
    const [connected, setConnected] = useState(socket.connected);
    const [roomId, setRoomId] = useState("");
    const [joinedRoom, setJoinedRoom] = useState("");
    const [users, setUsers] = useState([]);
    const [message, setMessage] = useState("");
    const [messages, setMessages] = useState([]);
    const [error, setError] = useState("");
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [hasOlderMessages, setHasOlderMessages] = useState(false);

    const debounceRef = useRef(null);
    const desiredRoomRef = useRef(null);
    const joinedRoomRef = useRef("");
    const codeRef = useRef("");
    const loadingOlderRef = useRef(false);
    const [isOwner, setIsOwner] = useState(false);
    const clearCodeDebounce = useCallback(() => {
        if (debounceRef.current) {
            clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }
    }, []);

    const sendPendingCode = useCallback(() => {
        clearCodeDebounce();

        const activeRoom = joinedRoomRef.current;

        if (activeRoom && socket.connected) {
            socket.emit("code-change", {
                roomId: activeRoom,
                code: codeRef.current
            });
        }
    }, [clearCodeDebounce]);

    const resetRoomState = useCallback(() => {
        clearCodeDebounce();
        joinedRoomRef.current = "";
        desiredRoomRef.current = null;
        loadingOlderRef.current = false;

        setJoinedRoom("");
        setUsers([]);
        setMessages([]);
        setMessage("");
        setCode("");
        codeRef.current = "";
        setLoadingOlder(false);
        setHasOlderMessages(false);
    }, [clearCodeDebounce]);

    const handleLogout = useCallback(() => {
        sendPendingCode();
        socket.disconnect();
        resetRoomState();
        setRoomId("");
        setConnected(false);
        setToken("");
        setUser(null);
        setError("");
        localStorage.removeItem("codesync_token");
        localStorage.removeItem("codesync_user");
    }, [resetRoomState, sendPendingCode]);

    useEffect(() => {
        if (!token) {
            if (socket.connected) {
                socket.disconnect();
            }
            return;
        }
        function onRoomInfo(info) {
    setIsOwner(Boolean(info?.isOwner));
}

function onRoomDeleted() {
    resetRoomState();
    setRoomId("");
    setError("This room was deleted by its owner.");
}



        function onConnect() {
            setConnected(true);
            setError("");

            const desiredRoom = desiredRoomRef.current;
            if (desiredRoom) {
                socket.emit("join-room", desiredRoom);
            }
        }

        function onDisconnect() {
            setConnected(false);
            joinedRoomRef.current = "";
            setUsers([]);
            setError("Connection lost. Reconnecting...");
            clearCodeDebounce();
        }

        function onConnectError(err) {
            setConnected(false);
            const msg = err?.message || "Connection failed.";

            if (
                msg.toLowerCase().includes("token") ||
                msg.toLowerCase().includes("auth")
            ) {
                localStorage.removeItem("codesync_token");
                localStorage.removeItem("codesync_user");
                setToken("");
                setUser(null);
                resetRoomState();
            }

            setError(msg);
        }

        function onRoomJoined(id) {
            desiredRoomRef.current = { roomId: id };
            joinedRoomRef.current = id;
            setJoinedRoom(id);
            setRoomId(id);
            setError("");
        }

        function onRoomLeft() {
            resetRoomState();
            setRoomId("");
            setError("");
        }

        function onRoomUsers(userList) {
            setUsers(Array.isArray(userList) ? userList : []);
        }

        function onCodeChange(payload) {
            const incomingCode =
                typeof payload === "string" ? payload : payload?.code;

            if (typeof incomingCode !== "string") return;

            if (
                payload &&
                typeof payload === "object" &&
                payload.roomId &&
                joinedRoomRef.current &&
                payload.roomId !== joinedRoomRef.current
            ) {
                return;
            }

            clearCodeDebounce();
            codeRef.current = incomingCode;
            setCode(incomingCode);
        }

        function onMessage(data) {
            if (!data?._id) return;
            setMessages(previous => mergeMessages(previous, [data]));
        }

        function onChatHistory(history) {
            const safeHistory = Array.isArray(history) ? history : [];
            setMessages(previous => mergeMessages(safeHistory, previous));
            setHasOlderMessages(safeHistory.length === CHAT_PAGE_SIZE);
            setLoadingOlder(false);
            loadingOlderRef.current = false;
        }

        function onOlderMessages(history) {
            const safeHistory = Array.isArray(history) ? history : [];
            setMessages(previous => mergeMessages(safeHistory, previous));
            setHasOlderMessages(safeHistory.length === CHAT_PAGE_SIZE);
            setLoadingOlder(false);
            loadingOlderRef.current = false;
        }

        function onErrorMessage(err) {
            setError(
                typeof err === "string"
                    ? err
                    : err?.message || "Something went wrong."
            );
            setLoadingOlder(false);
            loadingOlderRef.current = false;
        }

        socket.on("connect", onConnect);
        socket.on("disconnect", onDisconnect);
        socket.on("connect_error", onConnectError);
        socket.on("room-joined", onRoomJoined);
        socket.on("room-left", onRoomLeft);
        socket.on("room-users", onRoomUsers);
        socket.on("code-change", onCodeChange);
        socket.on("message", onMessage);
        socket.on("chat-history", onChatHistory);
        socket.on("older-messages", onOlderMessages);
        socket.on("error-message", onErrorMessage);
        socket.on("room-info", onRoomInfo);
        socket.on("room-deleted", onRoomDeleted);
        socket.auth = { token };
        if (!socket.connected) {
            socket.connect();
        } else {
            setConnected(true);
        }

        return () => {
            socket.off("connect", onConnect);
            socket.off("disconnect", onDisconnect);
            socket.off("connect_error", onConnectError);
            socket.off("room-joined", onRoomJoined);
            socket.off("room-left", onRoomLeft);
            socket.off("room-users", onRoomUsers);
            socket.off("code-change", onCodeChange);
            socket.off("message", onMessage);
            socket.off("chat-history", onChatHistory);
            socket.off("older-messages", onOlderMessages);
            socket.off("error-message", onErrorMessage);
            socket.off("room-info", onRoomInfo);
        socket.off("room-deleted", onRoomDeleted);
            clearCodeDebounce();
        };
    }, [token, clearCodeDebounce, resetRoomState]);

    async function handleAuthSubmit(event) {
    event.preventDefault();
    setError("");
    setAuthLoading(true);

    try {
        if (authMode === "register" && !otpSent) {
            const response = await fetch("/api/auth/send-otp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    username: authUsername.trim(),
                    email: email.trim()
                })
            });

            const data = await response.json();
            if (!response.ok) {
                setError(data.error || "Could not send OTP.");
                return;
            }

            setOtpSent(true);
            return;
        }

        const endpoint =
            authMode === "register" ? "/api/auth/register" : "/api/auth/login";

        const body =
            authMode === "register"
                ? {
                      username: authUsername.trim(),
                      email: email.trim(),
                      password,
                      otp: otp.trim()
                  }
                : { email: email.trim(), password };

        const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });

        const data = await response.json();

        if (!response.ok) {
            setError(data.error || "Authentication failed.");
            return;
        }

        localStorage.setItem("codesync_token", data.token);
        localStorage.setItem("codesync_user", JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
        setPassword("");
        setOtp("");
        setOtpSent(false);
    } catch {
        setError("Could not reach the server. Please try again.");
    } finally {
        setAuthLoading(false);
    }
}

    function handleCodeChange(value) {
        const newCode = value ?? "";

        codeRef.current = newCode;
        setCode(newCode);

        if (!connected || !joinedRoomRef.current) return;

        clearCodeDebounce();

        debounceRef.current = setTimeout(() => {
            const activeRoom = joinedRoomRef.current;

            if (activeRoom && socket.connected) {
                socket.emit("code-change", {
                    roomId: activeRoom,
                    code: codeRef.current
                });
            }

            debounceRef.current = null;
        }, 200);
    }

    function handleJoinRoom(event) {
        event.preventDefault();

        const cleanRoomId = roomId.trim();
        if (!cleanRoomId || !connected) return;

        setError("");
        desiredRoomRef.current = { roomId: cleanRoomId };
        socket.emit("join-room", { roomId: cleanRoomId });
    }

    function handleLeaveRoom() {
        if (!connected || !joinedRoomRef.current) return;

        sendPendingCode();
        socket.emit("leave-room");
    }

    function handleSendMessage(event) {
        event.preventDefault();

        const cleanMessage = message.trim();
        if (!cleanMessage || !connected || !joinedRoomRef.current) return;

        socket.emit("message", { message: cleanMessage });
        setMessage("");
    }

    function handleLoadOlderMessages() {
        if (
            !connected ||
            !joinedRoomRef.current ||
            !hasOlderMessages ||
            loadingOlderRef.current
        ) {
            return;
        }

        const oldestMessage = messages[0];
        if (!oldestMessage?._id) return;

        loadingOlderRef.current = true;
        setLoadingOlder(true);

        socket.emit("load-older-messages", {
            before: String(oldestMessage._id)
        });
    }

    return (
        <div className="app">
            <header className="navbar">
                <div className="brand">
                    <span className="logo">{"</>"}</span>
                    <h1>CodeSync</h1>
                </div>

                <div className="navbar-actions">
                    {user && (
                        <>
                            <span className="connection-status">
                                <span
                                    className={`status-dot ${
                                        connected ? "online" : "offline"
                                    }`}
                                />
                                {connected ? "Connected" : "Disconnected"}
                            </span>

                           {joinedRoom && isOwner && (
    <button
        className="leave-btn"
        disabled={!connected}
        onClick={() => {
            if (window.confirm("Delete this room, its code and chat permanently?")) {
                socket.emit("delete-room");
            }
        }}
    >
        Delete room
    </button>
)}

{joinedRoom && (
    <button
        className="leave-btn"
        onClick={handleLeaveRoom}
        disabled={!connected}
    >
        Leave room
    </button>
)}

                            <button
                                className="leave-btn"
                                onClick={handleLogout}
                            >
                                Logout ({user.username})
                            </button>
                        </>
                    )}
                </div>
            </header>
{!user ? (
                <main className="join-page">
                    <form className="join-card" onSubmit={handleAuthSubmit}>
                        <div className="join-icon">{"</>"}</div>

                        <h2>
                            {authMode === "register"
                                ? "Create an account"
                                : "Sign in to CodeSync"}
                        </h2>
                        <p>Collaborate and code together in real time.</p>

                        {authMode === "register" && (
                            <>
                                <label htmlFor="auth-username">Username</label>
                                <input
                                    id="auth-username"
                                    placeholder="Choose a username"
                                    value={authUsername}
                                    onChange={e => setAuthUsername(e.target.value)}
                                    minLength={2}
                                    maxLength={30}
                                    required
                                />
                            </>
                        )}

                        <label htmlFor="auth-email">Email</label>
                        <input
                            id="auth-email"
                            type="email"
                            placeholder="Enter your email"
                            value={email}
                            onChange={e => setEmail(e.target.value)}
                            required
                        />

                        <label htmlFor="auth-password">Password</label>
                        <input
                            id="auth-password"
                            type="password"
                            placeholder="At least 6 characters"
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                            minLength={6}
                            required
                        />

                        {/* OTP input appears right here after clicking "Send OTP" */}
                        {authMode === "register" && otpSent && (
                            <>
                                <label htmlFor="auth-otp">Email OTP</label>
                                <input
                                    id="auth-otp"
                                    placeholder="Enter 6-digit OTP"
                                    value={otp}
                                    onChange={e => setOtp(e.target.value)}
                                    maxLength={6}
                                    required
                                />
                            </>
                        )}

                        {error && (
                            <p className="error-message" role="alert">
                                {error}
                            </p>
                        )}

                        <button
                            className="primary-btn"
                            disabled={authLoading}
                            type="submit"
                        >
                            {authLoading
                                ? "Please wait..."
                                : authMode === "register"
                                  ? otpSent
                                      ? "Verify OTP & Create account"
                                      : "Send OTP"
                                  : "Sign in"}
                        </button>

                        <button
                            type="button"
                            className="load-older-btn"
          
                            onClick={() => {
                                setAuthMode(m =>
                                    m === "login" ? "register" : "login"
                                );
                                setOtpSent(false);
                                setOtp("");
                                setError("");
                            }}
                        >
                            {authMode === "login"
                                ? "Need an account? Register"
                                : "Already have an account? Sign in"}
                        </button>
                    </form>
                </main>
            ) : !joinedRoom ? (
                <main className="join-page">
                    <form className="join-card" onSubmit={handleJoinRoom}>
                        <div className="join-icon">{"</>"}</div>

                        <h2>Join a workspace</h2>
                        <p>Signed in as {user.username}</p>

                        <label htmlFor="roomId">Room ID</label>

                        <input
                            id="roomId"
                            placeholder="Enter or create a room ID"
                            value={roomId}
                            onChange={event => setRoomId(event.target.value)}
                            maxLength={64}
                            required
                        />

                        {error && (
                            <p className="error-message" role="alert">
                                {error}
                            </p>
                        )}

                        <button
                            className="primary-btn"
                            disabled={!connected || !roomId.trim()}
                            type="submit"
                        >
                            Join workspace
                        </button>
                    </form>
                </main>
            ) : (
                <main className="workspace">
                    <div className="workspace-header">
                        <div>
                            <h2>Room: {joinedRoom}</h2>
                            <p>Welcome, {user.username}</p>
                        </div>

                        <span className="users-count">
                            {users.length} online
                        </span>
                    </div>

                    {error && (
                        <p className="error-message workspace-error" role="alert">
                            {error}
                        </p>
                    )}

                    <div className="workspace-grid">
                        <section className="editor-panel">
                            <div className="panel-header">
                                <span>main.cpp</span>
                                <span className="language-tag">C++</span>
                            </div>

                            <div className="editor-container">
                                <Editor
                                    height="100%"
                                    defaultLanguage="cpp"
                                    theme="vs-dark"
                                    value={code}
                                    onChange={handleCodeChange}
                                    options={{
                                        fontSize: 14,
                                        minimap: { enabled: false },
                                        automaticLayout: true,
                                        padding: { top: 16 },
                                        scrollBeyondLastLine: false
                                    }}
                                />
                            </div>
                        </section>

                        <aside className="sidebar">
                            <section className="users-panel">
                                <div className="panel-header">
                                    <span>Online users</span>
                                    <span>{users.length}</span>
                                </div>

                                <div className="users-list">
                                    {users.map(u => (
                                        <div className="user-item" key={u.id}>
                                            <span className="avatar">
                                                {u.username?.[0]?.toUpperCase()}
                                            </span>

                                            <span>{u.username}</span>

                                            {u.id === socket.id && (
                                                <span className="you-tag">You</span>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </section>

                            <section className="chat-panel">
                                <div className="panel-header">
                                    Room chat
                                </div>

                                <div className="messages-list">
                                    {hasOlderMessages && (
                                        <button
                                            type="button"
                                            className="load-older-btn"
                                            onClick={handleLoadOlderMessages}
                                            disabled={loadingOlder || !connected}
                                        >
                                            {loadingOlder
                                                ? "Loading..."
                                                : "Load older messages"}
                                        </button>
                                    )}

                                    {messages.length === 0 && (
                                        <p className="empty-chat">
                                            No messages yet. Start a conversation!
                                        </p>
                                    )}

                                    {messages.map((msg, index) => (
                                        <div
                                            className="chat-message"
                                            key={msg._id ?? `${msg.createdAt}-${index}`}
                                        >
                                            <span className="message-author">
                                                {msg.username}
                                            </span>

                                            <div className="message-bubble">
                                                {msg.message}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <form
                                    className="chat-input"
                                    onSubmit={handleSendMessage}
                                >
                                    <input
                                        aria-label="Chat message"
                                        placeholder="Type a message..."
                                        value={message}
                                        onChange={event => setMessage(event.target.value)}
                                        maxLength={2000}
                                        disabled={!connected}
                                    />

                                    <button
                                        className="send-btn"
                                        disabled={!connected || !message.trim()}
                                        type="submit"
                                    >
                                        Send
                                    </button>
                                </form>
                            </section>
                        </aside>
                    </div>
                </main>
            )}
        </div>
    );
}

export default App;