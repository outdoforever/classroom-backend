import express from 'express';
import { and, eq, sql, desc, getTableColumns } from 'drizzle-orm';
import { db } from '../db/index.js';
import { classes, enrollments, user } from '../db/schema/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = express.Router();

router.get('/', async (req, res) => {
    try {
        const { classId, studentId } = req.query;
        const conditions = [];

        if (classId && Number.isFinite(Number(classId))) {
            conditions.push(eq(enrollments.classId, Number(classId)));
        }
        if (studentId) {
            conditions.push(eq(enrollments.studentId, String(studentId)));
        }

        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

        const list = await db
            .select({
                ...getTableColumns(enrollments),
                student: { ...getTableColumns(user) },
                class: { ...getTableColumns(classes) },
            })
            .from(enrollments)
            .innerJoin(user, eq(enrollments.studentId, user.id))
            .innerJoin(classes, eq(enrollments.classId, classes.id))
            .where(whereClause)
            .orderBy(desc(enrollments.createdAt));

        res.status(200).json({ data: list });
    } catch (e) {
        console.error(`GET /enrollments error ${e}`);
        res.status(500).json({ error: 'Failed to get enrollments' });
    }
});

router.post('/', requireAuth, async (req, res) => {
    try {
        const { studentId, classId, inviteCode } = req.body;

        if (!studentId) {
            return res.status(400).json({ error: 'studentId is required' });
        }

        let targetClass;
        if (classId) {
            [targetClass] = await db.select().from(classes).where(eq(classes.id, Number(classId)));
        } else if (inviteCode) {
            [targetClass] = await db
                .select()
                .from(classes)
                .where(eq(classes.inviteCode, String(inviteCode).trim().toUpperCase()));
        }

        if (!targetClass) {
            return res.status(404).json({ error: 'Class not found or invalid invite code' });
        }

        const [existing] = await db
            .select()
            .from(enrollments)
            .where(and(eq(enrollments.studentId, String(studentId)), eq(enrollments.classId, targetClass.id)));

        if (existing) {
            return res.status(409).json({ error: 'Student is already enrolled in this class' });
        }

        const countResult = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(enrollments)
            .where(eq(enrollments.classId, targetClass.id));

        const currentCount = countResult[0]?.count ?? 0;
        if (currentCount >= targetClass.capacity) {
            return res.status(400).json({ error: 'Class has reached maximum capacity' });
        }

        const [created] = await db
            .insert(enrollments)
            .values({
                studentId: String(studentId),
                classId: targetClass.id,
            })
            .returning();

        res.status(201).json({ data: created });
    } catch (e) {
        console.error(`POST /enrollments error ${e}`);
        res.status(500).json({ error: 'Failed to enroll student' });
    }
});

router.delete('/:id', requireRole('admin', 'teacher'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid enrollment ID' });

        const [deleted] = await db.delete(enrollments).where(eq(enrollments.id, id)).returning();
        if (!deleted) return res.status(404).json({ error: 'Enrollment not found' });

        res.status(200).json({ data: deleted });
    } catch (e) {
        console.error(`DELETE /enrollments/:id error ${e}`);
        res.status(500).json({ error: 'Failed to unenroll student' });
    }
});

export default router;
