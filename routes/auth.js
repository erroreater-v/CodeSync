import express from "express";//creating authentification Apis
import bcrypt from "bcryptjs";//securely store passwords and otps
import jwt from "jsonwebtoken";//Identify authenticated users
import crypto from "node:crypto";//Generate unpredictable OTPs
import nodemailer from "nodemailer";//Send OTP to users
import User from "../models/User.js";//Store registered users
import Otp from "../models/Otp.js";//Temporarily store OTP hashes

const router = express.Router();

async function sendOtpEmail(to, otp) {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
            "api-key": process.env.BREVO_API_KEY?.trim(),
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            sender: { name: "CodeSync", email: process.env.EMAIL_USER?.trim() },
            to: [{ email: to }],
            subject: "Your CodeSync verification code",
            textContent: `Your CodeSync OTP is ${otp}. It expires in 5 minutes.`
        }),
        signal: AbortSignal.timeout(10_000)
    });

    if (!response.ok) {
        throw new Error(`Brevo ${response.status}: ${await response.text()}`);
    }
}
function signToken(user) {
    return jwt.sign(
        { id: user._id.toString(), username: user.username },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
    );
}

router.post("/send-otp", async (req, res) => {
    try {
        const username = req.body?.username?.trim();
        const email = req.body?.email?.trim().toLowerCase();

        if (!username || !email) {
            return res.status(400).json({ error: "Username and email are required." });
        }

        const existing = await User.findOne({ $or: [{ email }, { username }] });
        if (existing) {
            return res.status(409).json({
                error: "Username or email is already in use."
            });
        }

        const otp = String(crypto.randomInt(100000, 1000000));
        const otpHash = await bcrypt.hash(otp, 10);

        await Otp.deleteMany({ email });
        await Otp.create({ email, otpHash });

        await sendOtpEmail(email, otp);

        res.json({ message: "OTP sent to your email." });
    } catch (error) {
        console.error("Send OTP error:", error);
        res.status(500).json({ error: "Failed to send OTP. Check email settings." });
    }
});

router.post("/register", async (req, res) => {
    try {
        const username = req.body?.username?.trim();
        const email = req.body?.email?.trim().toLowerCase();
        const password = req.body?.password;
        const otp = req.body?.otp?.trim();

        if (!username || !email || !password || password.length < 6 || !otp) {
            return res.status(400).json({
                error: "Username, email, password (6+ chars), and OTP are required."
            });
        }

        const otpRecord = await Otp.findOne({ email });
        if (!otpRecord) {
            return res.status(400).json({
                error: "OTP expired or not found. Please request a new one."
            });
        }

        const otpValid = await bcrypt.compare(otp, otpRecord.otpHash);
        if (!otpValid) {
            return res.status(400).json({ error: "Invalid OTP." });
        }

        const existing = await User.findOne({ $or: [{ email }, { username }] });
        if (existing) {
            return res.status(409).json({
                error: "Username or email is already in use."
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const user = await User.create({ username, email, passwordHash });
        await Otp.deleteMany({ email });

        res.status(201).json({
            token: signToken(user),
            user: { id: user._id, username: user.username, email: user.email }
        });
    } catch (error) {
        console.error("Register error:", error);
        res.status(500).json({ error: "Registration failed." });
    }
});

router.post("/login", async (req, res) => {
    try {
        const email = req.body?.email?.trim().toLowerCase();
        const password = req.body?.password;

        if (!email || !password) {
            return res.status(400).json({ error: "Email and password are required." });
        }

        const user = await User.findOne({ email });
        if (!user) {
            return res.status(401).json({ error: "Invalid email or password." });
        }

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) {
            return res.status(401).json({ error: "Invalid email or password." });
        }

        res.json({
            token: signToken(user),
            user: { id: user._id, username: user.username, email: user.email }
        });
    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({ error: "Login failed." });
    }
});

export default router;