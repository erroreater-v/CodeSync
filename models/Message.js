
import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
    {
        roomId: {
            type: String,
            required: true,
            trim: true,
            maxlength: 64
        },
        username: {
            type: String,
            required: true,
            trim: true,
            maxlength: 30
        },
        message: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2000
        }
    },
    { timestamps: true }
);

messageSchema.index({
    roomId: 1,
    createdAt: -1,
    _id: -1
});

export default mongoose.model("Message", messageSchema);
