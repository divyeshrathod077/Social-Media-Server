import mongoose from "mongoose";

const UserModerationSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      unique: true,
    },
    isBlocked: {
      type: Boolean,
      default: false,
    },
    reason: {
      type: String,
      default: "",
    },
    blockedAt: Date,
    unblockedAt: Date,
  },
  { timestamps: true }
);

const UserModeration = mongoose.model("UserModeration", UserModerationSchema);

export const isUserBlocked = async (userId) => {
  if (!userId) return false;
  const record = await UserModeration.findOne({ userId: String(userId) });
  return Boolean(record?.isBlocked);
};

export default UserModeration;
