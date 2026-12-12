import type { Request, Response, NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../lib/auth.js";

type Role = "admin" | "teacher" | "student";

export const attachSession = async (req: Request, _res: Response, next: NextFunction) => {
    try {
        const session = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers),
        });

        if (session?.user) {
            const role = (session.user as { role?: string }).role;
            req.user = {
                id: session.user.id,
                name: session.user.name,
                email: session.user.email,
                role: role === "admin" || role === "teacher" || role === "student" ? role : "student",
            };
        }
    } catch {
        // Proceed as unauthenticated guest if session lookup fails
    }
    next();
};

export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
        return res.status(401).json({ error: "Unauthorized. Please sign in." });
    }
    next();
};

export const requireRole = (...allowedRoles: Role[]) => {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.user) {
            return res.status(401).json({ error: "Unauthorized. Please sign in." });
        }
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ error: "Forbidden. Insufficient permissions." });
        }
        next();
    };
};
