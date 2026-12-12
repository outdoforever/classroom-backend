import express from 'express';
import crypto from 'node:crypto';
import { and, or, ilike, eq, sql, getTableColumns, desc, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { user, classes, enrollments } from '../db/schema/index.js';
import { requireRole } from '../middleware/auth.js';
import { auth } from '../lib/auth.js';

const router = express.Router();

router.get("/", async (req, res) => {
    try {
        const { search, role, sortField, sortOrder, page = 1, limit = 10 } = req.query;

        const currentPage = Math.max(1, Number(page) || 1);
        const limitPerPage = Math.max(1, Number(limit) || 10);

        const offset = (currentPage - 1) * limitPerPage;

        const filterConditions = [];

        if (search) {
            filterConditions.push(
                or(
                    ilike(user.name, `%${search}%`),
                    ilike(user.email, `%${search}%`)
                )
            );
        }

        if (role && role !== 'all') {
            filterConditions.push(eq(user.role, String(role) as 'student' | 'teacher' | 'admin'));
        }

        const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;

        const countResult = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(user)
            .where(whereClause);

        const totalCount = countResult[0]?.count ?? 0;

        const orderByClause =
            sortField === 'name'
                ? sortOrder === 'asc' ? asc(user.name) : desc(user.name)
                : sortField === 'email'
                    ? sortOrder === 'asc' ? asc(user.email) : desc(user.email)
                    : sortField === 'role'
                        ? sortOrder === 'asc' ? asc(user.role) : desc(user.role)
                        : sortOrder === 'asc' ? asc(user.createdAt) : desc(user.createdAt);

        const usersList = await db
            .select({
                ...getTableColumns(user),
            })
            .from(user)
            .where(whereClause)
            .orderBy(orderByClause)
            .limit(limitPerPage)
            .offset(offset);

        res.status(200).json({
            data: usersList,
            pagination: {
                page: currentPage,
                limit: limitPerPage,
                total: totalCount,
                totalPages: Math.ceil(totalCount / limitPerPage),
            }
        });

    } catch (e) {
        console.error(`GET /users error ${e}`);
        res.status(500).json({ error: 'Failed to get users' });
    }
});

router.get("/:id", async (req, res) => {
    try {
        const id = req.params.id;
        const [foundUser] = await db.select().from(user).where(eq(user.id, id));
        if (!foundUser) return res.status(404).json({ error: 'User not found' });

        const teachingClasses = await db.select().from(classes).where(eq(classes.teacherId, id));
        const enrolledClasses = await db
            .select({
                enrollmentId: enrollments.id,
                enrolledAt: enrollments.createdAt,
                class: { ...getTableColumns(classes) },
            })
            .from(enrollments)
            .innerJoin(classes, eq(enrollments.classId, classes.id))
            .where(eq(enrollments.studentId, id));

        res.status(200).json({
            data: {
                ...foundUser,
                teachingClasses,
                enrolledClasses,
            },
        });
    } catch (e) {
        console.error(`GET /users/:id error ${e}`);
        res.status(500).json({ error: 'Failed to get user' });
    }
});

router.post("/", requireRole('admin'), async (req, res) => {
    try {
        const { name, email, password, role = 'student', image, imageCldPubId } = req.body;
        if (!name || !email) {
            return res.status(400).json({ error: 'Name and email are required' });
        }

        if (password && String(password).length >= 8) {
            const created = await auth.api.signUpEmail({
                body: {
                    name,
                    email,
                    password: String(password),
                    role,
                    ...(image ? { image } : {}),
                    ...(imageCldPubId ? { imageCldPubId } : {}),
                },
            });
            return res.status(201).json({ data: created.user });
        }

        const [created] = await db
            .insert(user)
            .values({
                id: crypto.randomUUID(),
                name,
                email,
                role,
                emailVerified: true,
                image: image || null,
                imageCldPubId: imageCldPubId || null,
            })
            .returning();

        res.status(201).json({ data: created });
    } catch (e) {
        console.error(`POST /users error ${e}`);
        res.status(500).json({ error: 'Failed to create user' });
    }
});

const updateUser = async (req: express.Request, res: express.Response) => {
    try {
        const id = String(req.params.id);
        const { name, email, role, image, imageCldPubId } = req.body;

        const [updated] = await db
            .update(user)
            .set({
                ...(name !== undefined ? { name } : {}),
                ...(email !== undefined ? { email } : {}),
                ...(role !== undefined ? { role } : {}),
                ...(image !== undefined ? { image } : {}),
                ...(imageCldPubId !== undefined ? { imageCldPubId } : {}),
            })
            .where(eq(user.id, id))
            .returning();

        if (!updated) return res.status(404).json({ error: 'User not found' });
        res.status(200).json({ data: updated });
    } catch (e) {
        console.error(`UPDATE /users/:id error ${e}`);
        res.status(500).json({ error: 'Failed to update user' });
    }
};

router.put("/:id", requireRole('admin'), updateUser);
router.patch("/:id", requireRole('admin'), updateUser);

router.delete("/:id", requireRole('admin'), async (req, res) => {
    try {
        const id = String(req.params.id);

        const assignedClasses = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(classes)
            .where(eq(classes.teacherId, id));

        if ((assignedClasses[0]?.count ?? 0) > 0) {
            return res.status(409).json({
                error: 'Cannot delete teacher while they are assigned to classes. Reassign or delete those classes first.',
            });
        }

        const [deleted] = await db.delete(user).where(eq(user.id, id)).returning();
        if (!deleted) return res.status(404).json({ error: 'User not found' });

        res.status(200).json({ data: deleted });
    } catch (e) {
        console.error(`DELETE /users/:id error ${e}`);
        res.status(500).json({ error: 'Failed to delete user' });
    }
});

export default router;
