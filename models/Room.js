import mongoose from "mongoose";

const roomSchema = new mongoose.Schema(
    {    ownerId: { type: String },
        roomId: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            maxlength: 64
        },
        code: {
            type: String,
            default: "",
            maxlength: 100000
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        lastActiveAt: {
            type: Date,
            default: Date.now
        }
    },
    { timestamps: true }
);

export default mongoose.model("Room", roomSchema);