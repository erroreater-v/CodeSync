import { useEffect, useState, useRef } from "react";
import { socket } from "./socket";
import Editor from "@monaco-editor/react";
import "./App.css";

function App() {
    const [code, setCode] = useState("");
    const [connected, setConnected] = useState(false);
    const [username, setUsername] = useState("");
    const [roomId, setRoomId] = useState("");
    const [joinedRoom, setJoinedRoom] = useState("");
    const [users, setUsers] = useState([]);
    const [message, setMessage] = useState("");
    const [messages, setMessages] = useState([]);
    const [error, setError] = useState("");
    const debounceRef = useRef(null);

    useEffect(() => {
        function onConnect() {
            setConnected(true);
        }

        function onRoomJoined(id) {
            setJoinedRoom(id);
            setError("");
            console.log("Successfully joined:", id);
        }

        function onRoomLeft() {
            setJoinedRoom("");
            setRoomId("");
            setUsers([]);
            setMessages([]);
            setMessage("");
            setCode("");
            setError("");
            clearTimeout(debounceRef.current);
            debounceRef.current = null;
            console.log("room-left");
        }

        function onRoomUsers(userList) {
            setUsers(userList);
        }

        function onCodeChange(newCode) {
            setCode(newCode);
        }

        function onMessage(data) {
            setMessages((prev) => [...prev, data]);
        }

        function onChatHistory(history) {
            setMessages(history);
        }

        function onErrorMessage(err) {
            setError(err);
        }

        function onDisconnect() {
            setConnected(false);
            setJoinedRoom("");
            setUsers([]);
            setMessages([]);
            setMessage("");
            setCode("");
            setError("");
            clearTimeout(debounceRef.current);
            debounceRef.current = null;
        }

        socket.on("connect", onConnect);
        socket.on("disconnect", onDisconnect);
        socket.on("room-joined", onRoomJoined);
        socket.on("room-left", onRoomLeft);
        socket.on("room-users", onRoomUsers);
        socket.on("message", onMessage);
        socket.on("code-change", onCodeChange);
        socket.on("chat-history", onChatHistory);
        socket.on("error-message", onErrorMessage);

        socket.connect();

        return () => {
            socket.off("connect", onConnect);
            socket.off("disconnect", onDisconnect);
            socket.off("room-joined", onRoomJoined);
            socket.off("room-left", onRoomLeft);
            socket.off("room-users", onRoomUsers);
            socket.off("message", onMessage);
            socket.off("code-change", onCodeChange);
            socket.off("chat-history", onChatHistory);
            socket.off("error-message", onErrorMessage);
            clearTimeout(debounceRef.current);
            debounceRef.current = null;
            socket.disconnect();
        };
    }, []);

    function handleCodeChange(value) {
        const newCode = value ?? "";
        setCode(newCode);

        if (!connected || !joinedRoom) return;

        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            socket.emit("code-change", newCode);
            debounceRef.current = null;
        }, 200);
    }

    function handleSendMessage() {
        if (!message.trim() || !connected || !joinedRoom) return;

        socket.emit("message", {
            message: message.trim()
        });
        setMessage("");
    }

    function handleJoinRoom() {
        if (!username.trim() || !roomId.trim() || !connected) return;

        setError("");
        socket.emit("join-room", {
            roomId: roomId.trim(),
            username: username.trim()
        });
    }

    function handleLeaveRoom() {
        if (!connected || !joinedRoom) return;

        if (debounceRef.current !== null) {
            clearTimeout(debounceRef.current);
            debounceRef.current = null;
            socket.emit("code-change", code);
        }
        socket.emit("leave-room");
    }

    return (
        <div className="app">
            <header className="navbar">
                <div className="brand">
                    <span className="logo">{"</>"}</span>
                    <h1>CodeSync</h1>
                </div>

                <div className="navbar-actions">
                    <span className="connection-status">
                        <span
                            className={`status-dot ${
                                connected ? "online" : "offline"
                            }`}
                        />
                        {connected ? "Connected" : "Disconnected"}
                    </span>

                    {joinedRoom && (
                        <button
                            className="leave-btn"
                            onClick={handleLeaveRoom}
                            disabled={!connected}
                        >
                            Leave room
                        </button>
                    )}
                </div>
            </header>

            {!joinedRoom ? (
                <main className="join-page">
                    <form
                        className="join-card"
                        onSubmit={(e) => {
                            e.preventDefault();
                            handleJoinRoom();
                        }}
                    >
                        <div className="join-icon">{"</>"}</div>

                        <h2>Join a workspace</h2>
                        <p>Collaborate and code together in real time.</p>

                        <label htmlFor="username">Username</label>
                        <input
                            id="username"
                            placeholder="Enter your username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            required
                        />

                        <label htmlFor="roomId">Room ID</label>
                        <input
                            id="roomId"
                            placeholder="Enter or create a room ID"
                            value={roomId}
                            onChange={(e) => setRoomId(e.target.value)}
                            required
                        />

                        {error && (
                            <p style={{ color: "#f87171", fontSize: "0.875rem", margin: 0 }}>
                                {error}
                            </p>
                        )}

                        <button
                            className="primary-btn"
                            disabled={!connected || !username.trim() || !roomId.trim()}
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
                            <p>Welcome, {username.trim()}</p>
                        </div>

                        <span className="users-count">
                            {users.length} online
                        </span>
                    </div>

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
                                    {users.map((user) => (
                                        <div
                                            className="user-item"
                                            key={user.id}
                                        >
                                            <span className="avatar">
                                                {user.username?.[0]?.toUpperCase()}
                                            </span>

                                            <span>{user.username}</span>

                                            {user.id === socket.id && (
                                                <span className="you-tag">
                                                    You
                                                </span>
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
                                    {messages.length === 0 && (
                                        <p className="empty-chat">
                                            No messages yet. Start a conversation!
                                        </p>
                                    )}

                                    {messages.map((msg, index) => (
                                        <div
                                            className="chat-message"
                                            key={msg._id ?? index}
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
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        handleSendMessage();
                                    }}
                                >
                                    <input
                                        aria-label="Chat message"
                                        placeholder="Type a message..."
                                        value={message}
                                        onChange={(e) =>
                                            setMessage(e.target.value)
                                        }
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