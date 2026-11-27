import express from "express";
import { verifyAdmin } from "../middleware/adminAuth.js";
import {
  adminLogin,
  blockPostAuthor,
  deletePost,
  deleteUser,
  getOverview,
  getPosts,
  getUsers,
  setUserBlock,
} from "../controllers/admin.js";

const router = express.Router();

router.post("/login", adminLogin);

router.get("/overview", verifyAdmin, getOverview);
router.get("/users", verifyAdmin, getUsers);
router.patch("/users/:id/block", verifyAdmin, setUserBlock);
router.delete("/users/:id", verifyAdmin, deleteUser);
router.get("/posts", verifyAdmin, getPosts);
router.delete("/posts/:id", verifyAdmin, deletePost);
router.post("/posts/:id/block-author", verifyAdmin, blockPostAuthor);

export default router;
