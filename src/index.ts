import AgentAPI from "apminsight";
AgentAPI.config()

import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./lib/auth.js";

import departmentsRouter from "./routes/departments.js";
import subjectsRouter from "./routes/subjects.js";
import usersRouter from "./routes/users.js";
import classesRouter from "./routes/classes.js";
import enrollmentsRouter from "./routes/enrollments.js";
import dashboardRouter from "./routes/dashboard.js";
import securityMiddleware from "./middleware/security.js";
import { attachSession } from "./middleware/auth.js";

const app = express();
const PORT = 8000;


if (!process.env.FRONTEND_URL) throw new Error('Frontend_URL is not set in .env file');

const allowedOrigins = process.env.FRONTEND_URL
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

app.use(cors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true
}))

app.all('/api/auth/*splat', toNodeHandler(auth));

app.use(express.json());

app.use(attachSession);
app.use(securityMiddleware);

app.use('/api/departments', departmentsRouter);
app.use('/api/subjects', subjectsRouter);
app.use('/api/users', usersRouter);
app.use('/api/classes', classesRouter);
app.use('/api/enrollments', enrollmentsRouter);
app.use('/api/dashboard', dashboardRouter);

app.get("/", (req, res) => {
    res.send("Backend server is running!");
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});