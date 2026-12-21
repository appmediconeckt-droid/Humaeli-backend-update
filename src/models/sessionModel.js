

import mongoose from "../persistence/mongoose.js";

const sessionSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,

    },
    refreshToken: {
        type: String,
        required: true,
        unique: true,
    },
    isActive: {
        type: Boolean,
        default: true
    },
    deviceId: { type: String, default: null },
    // Updated only when the client reports user activity.
    lastActivityAt: {
        type: Date,
        default: Date.now,
        index: true
    },

    logoutAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true
});


export default mongoose.model("Session", sessionSchema);
