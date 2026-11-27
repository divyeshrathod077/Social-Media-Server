import jwt from "jsonwebtoken";

export const verifyAdmin = async (req, res, next) => {
  try {
    let token = req.header("Authorization");

    if (!token) {
      return res.status(403).json({ msg: "Admin access denied." });
    }

    if (token.startsWith("Bearer ")) {
      token = token.slice(7).trim();
    }

    const verified = jwt.verify(token, process.env.JWT_SECRET);
    if (verified?.role !== "admin") {
      return res.status(403).json({ msg: "Admin access denied." });
    }

    req.admin = verified;
    next();
  } catch (err) {
    res.status(401).json({ msg: "Invalid or expired admin session." });
  }
};
