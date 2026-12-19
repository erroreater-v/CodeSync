
# CodeSync

A real-time collaborative coding workspace that allows multiple users to edit code, communicate, and collaborate within shared rooms.

## Features

- Real-time collaborative code editing
- Monaco Editor with C++ syntax highlighting
- Room-based collaboration
- Online user presence tracking
- Real-time room chat
- Chat history for newly joined users
- Room-specific code state
- Debounced code updates (200 ms)
- Responsive dark-themed interface
- Connection and disconnection handling
## Screenshots

### Join Room
![Join Room](./screenshots/join-room.png)

### Collaborative Workspace
![Workspace](./screenshots/workspace.png)


## Tech Stack

**Frontend:** React, Vite, Monaco Editor, Socket.IO Client, CSS

**Backend:** Node.js, Express.js, Socket.IO

**Storage:** In-memory JavaScript Maps

## Architecture

```mermaid
flowchart LR
    A[React Client A] <-->|Socket.IO| B[Node.js Server]
    C[React Client B] <-->|Socket.IO| B
    B <--> D[Room Code State]
    B <--> E[Chat History]
```

The server manages room membership, user presence, message history and shared code state. Socket.IO broadcasts updates to clients within the corresponding room.

Client-side debouncing reduces unnecessary network events during continuous typing.

## Getting Started

### Prerequisites

- Node.js
- npm

### Start the backend

```bash
npm install
node server.js
```

The backend runs on port 3000.

### Start the frontend

Open a separate terminal:

```bash
cd client
npm install
npm run dev
```

Open http://localhost:5173 in your browser.

To test collaboration, open multiple browser tabs and join the same room using different usernames.

## Current Limitations

- Code and chat history are stored in memory and reset when the server restarts.
- No user authentication or persistent database.
- Code synchronisation uses full document snapshots rather than conflict-free concurrent editing.
- Code execution is not currently supported.

## Future Improvements

- JWT-based authentication
- Persistent database storage
- Multiple programming language support
- CRDT-based collaborative editing
- Integrated code execution
- Cloud deployment

## Author

Vansh Dubey

B.Tech. Electronics Engineering, IIT (BHU), Varanasi
