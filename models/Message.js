import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
    {
        roomId: { type: String, required: true },
        username: { type: String, required: true },
        message: { type: String, required: true }
    },
    { timestamps: true }
);

messageSchema.index({ roomId: 1, createdAt: -1 });

export default mongoose.model("Message", messageSchema);