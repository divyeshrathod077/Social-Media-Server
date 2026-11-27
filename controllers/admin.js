import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";
import User from "../models/User.js";
import Post from "../models/Post.js";
import UserModeration from "../models/UserModeration.js";

const DEFAULT_ADMIN = {
  firstName: "Social",
  lastName: "Admin",
  email: process.env.ADMIN_EMAIL || "admin@socialvibe.com",
  password: process.env.ADMIN_PASSWORD || "Admin@12345",
};

const PAGE_SIZE = 8;

export const ensureDefaultAdmin = async () => {
  const email = DEFAULT_ADMIN.email.toLowerCase();
  const existing = await Admin.findOne({ email });
  if (existing) return existing;

  const anyAdmin = await Admin.countDocuments();
  if (anyAdmin > 0) return null;

  const passwordHash = await bcrypt.hash(DEFAULT_ADMIN.password, 10);
  try {
    return await Admin.create({
      firstName: DEFAULT_ADMIN.firstName,
      lastName: DEFAULT_ADMIN.lastName,
      email,
      password: passwordHash,
    });
  } catch (err) {
    if (err.code === 11000) return Admin.findOne({ email });
    throw err;
  }
};

const publicAdmin = (admin) => ({
  _id: admin._id,
  firstName: admin.firstName,
  lastName: admin.lastName,
  email: admin.email,
});

const parsePage = (value) => {
  const page = Number.parseInt(value, 10);
  return Number.isNaN(page) || page < 1 ? 1 : page;
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const countLikes = (likes) => {
  if (!likes) return 0;
  if (likes instanceof Map) {
    let count = 0;
    for (const value of likes.values()) {
      if (value) count += 1;
    }
    return count;
  }
  const plain = typeof likes.toObject === "function" ? likes.toObject() : likes;
  return Object.values(plain).filter(Boolean).length;
};

export const adminLogin = async (req, res) => {
  try {
    await ensureDefaultAdmin();

    const email = String(req.body.email || "").trim().toLowerCase();
    const password = req.body.password || "";

    if (!email || !password) {
      return res.status(400).json({ msg: "Email and password are required." });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(400).json({ msg: "Admin account does not exist." });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(400).json({ msg: "Invalid admin credentials." });
    }

    const token = jwt.sign(
      { id: admin._id, role: "admin" },
      process.env.JWT_SECRET,
      { expiresIn: "12h" }
    );

    res.status(200).json({ token, admin: publicAdmin(admin) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const getOverview = async (req, res) => {
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [totalUsers, blockedUsers, totalPosts, postsToday, recentUsers, recentPosts] =
      await Promise.all([
        User.countDocuments(),
        UserModeration.countDocuments({ isBlocked: true }),
        Post.countDocuments(),
        Post.countDocuments({ createdAt: { $gte: startOfDay } }),
        User.find()
          .select("-password")
          .sort({ createdAt: -1 })
          .limit(5),
        Post.find().sort({ createdAt: -1 }).limit(5),
      ]);

    res.status(200).json({
      stats: {
        totalUsers,
        blockedUsers,
        activeUsers: Math.max(totalUsers - blockedUsers, 0),
        totalPosts,
        postsToday,
      },
      recentUsers,
      recentPosts,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const getUsers = async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const search = String(req.query.search || "").trim();
    const safeSearch = search ? escapeRegex(search) : "";
    const filter = safeSearch
      ? {
          $or: [
            { firstName: { $regex: safeSearch, $options: "i" } },
            { lastName: { $regex: safeSearch, $options: "i" } },
            { email: { $regex: safeSearch, $options: "i" } },
          ],
        }
      : {};

    const total = await User.countDocuments(filter);
    const users = await User.find(filter)
      .select("-password")
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE);

    const ids = users.map((user) => String(user._id));
    const [moderation, postCounts] = await Promise.all([
      UserModeration.find({ userId: { $in: ids } }),
      Post.aggregate([
        { $match: { userId: { $in: ids } } },
        { $group: { _id: "$userId", count: { $sum: 1 } } },
      ]),
    ]);

    const blockedMap = new Map(
      moderation.map((item) => [item.userId, item])
    );
    const postMap = new Map(postCounts.map((item) => [item._id, item.count]));

    res.status(200).json({
      users: users.map((user) => {
        const id = String(user._id);
        const record = blockedMap.get(id);
        return {
          ...user.toObject(),
          isBlocked: Boolean(record?.isBlocked),
          blockReason: record?.reason || "",
          postCount: postMap.get(id) || 0,
        };
      }),
      page,
      pages: Math.max(Math.ceil(total / PAGE_SIZE), 1),
      total,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const setUserBlock = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ msg: "User not found." });
    }
    const blocked = Boolean(req.body.blocked);
    const reason = String(req.body.reason || "").trim();

    const user = await User.findById(id).select("-password");
    if (!user) {
      return res.status(404).json({ msg: "User not found." });
    }

    const record = await UserModeration.findOneAndUpdate(
      { userId: String(user._id) },
      {
        isBlocked: blocked,
        reason: blocked ? reason : "",
        ...(blocked
          ? { blockedAt: new Date(), unblockedAt: null }
          : { unblockedAt: new Date() }),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({
      msg: blocked ? "User blocked." : "User unblocked.",
      user: {
        ...user.toObject(),
        isBlocked: record.isBlocked,
        blockReason: record.reason || "",
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const deleteUser = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ msg: "User not found." });
    }
    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ msg: "User not found." });
    }

    const userId = String(id);
    await Promise.all([
      User.findByIdAndDelete(id),
      User.updateMany({ friends: userId }, { $pull: { friends: userId } }),
      Post.deleteMany({ userId }),
      UserModeration.deleteOne({ userId }),
    ]);

    res.status(200).json({ msg: "User and their posts were deleted." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const getPosts = async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const search = String(req.query.search || "").trim();
    const safeSearch = search ? escapeRegex(search) : "";
    const filter = safeSearch
      ? {
          $or: [
            { description: { $regex: safeSearch, $options: "i" } },
            { firstName: { $regex: safeSearch, $options: "i" } },
            { lastName: { $regex: safeSearch, $options: "i" } },
          ],
        }
      : {};

    const total = await Post.countDocuments(filter);
    const posts = await Post.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE);

    const authorIds = [...new Set(posts.map((post) => String(post.userId)))];
    const moderation = await UserModeration.find({
      userId: { $in: authorIds },
      isBlocked: true,
    });
    const blockedIds = new Set(moderation.map((item) => item.userId));

    res.status(200).json({
      posts: posts.map((post) => ({
        _id: post._id,
        userId: post.userId,
        firstName: post.firstName,
        lastName: post.lastName,
        description: post.description || "",
        picturePath: post.picturePath || "",
        videoPath: post.videoPath || "",
        location: post.location || "",
        likes: countLikes(post.likes),
        comments: post.comments?.length || 0,
        authorBlocked: blockedIds.has(String(post.userId)),
        createdAt: post.createdAt,
      })),
      page,
      pages: Math.max(Math.ceil(total / PAGE_SIZE), 1),
      total,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const deletePost = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ msg: "Post not found." });
    }
    const post = await Post.findByIdAndDelete(req.params.id);
    if (!post) {
      return res.status(404).json({ msg: "Post not found." });
    }
    res.status(200).json({ msg: "Post deleted." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const blockPostAuthor = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ msg: "Post not found." });
    }
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ msg: "Post not found." });
    }

    const user = await User.findById(post.userId).select("-password");
    if (!user) {
      return res.status(404).json({ msg: "Post author no longer exists." });
    }

    const reason = String(req.body.reason || "Blocked from a post.").trim();
    await UserModeration.findOneAndUpdate(
      { userId: String(user._id) },
      {
        isBlocked: true,
        reason,
        blockedAt: new Date(),
        unblockedAt: null,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({
      msg: `${user.firstName} ${user.lastName} was blocked.`,
      userId: String(user._id),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
