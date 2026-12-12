import express from "express";
import { and, or, ilike, eq, desc, asc, gte, lte, sql, getTableColumns } from "drizzle-orm";
import { db } from "../db/index.js";
import { classes, departments, enrollments, subjects, user } from "../db/schema/index.js";
import { requireRole } from "../middleware/auth.js";

const router = express.Router();

const generateInviteCode = () => Math.random().toString(36).substring(2, 9).toUpperCase();

router.get("/", async (req, res) => {
    try {
        const {
            search,
            subject,
            teacher,
            status,
            minCapacity,
            maxCapacity,
            startDate,
            endDate,
            sortField,
            sortOrder,
            page = 1,
            limit = 10,
        } = req.query;

        const currentPage = Math.max(1, Number(page) || 1);
        const limitPerPage = Math.max(1, Number(limit) || 10);

        const offset = (currentPage - 1) * limitPerPage;

        const filterConditions = [];

        if (search) {
            filterConditions.push(
                or(
                    ilike(classes.name, `%${search}%`),
                    ilike(classes.inviteCode, `%${search}%`)
                )
            );
        }

        if (subject && subject !== 'all') {
            filterConditions.push(eq(subjects.name, String(subject)));
        }

        if (teacher && teacher !== 'all') {
            filterConditions.push(eq(user.name, String(teacher)));
        }

        if (status && status !== 'all') {
            filterConditions.push(eq(classes.status, String(status) as 'active' | 'inactive' | 'archived'));
        }

        if (minCapacity && Number.isFinite(Number(minCapacity))) {
            filterConditions.push(gte(classes.capacity, Number(minCapacity)));
        }

        if (maxCapacity && Number.isFinite(Number(maxCapacity))) {
            filterConditions.push(lte(classes.capacity, Number(maxCapacity)));
        }

        if (startDate) {
            const parsedStart = new Date(String(startDate));
            if (!Number.isNaN(parsedStart.getTime())) {
                filterConditions.push(gte(classes.createdAt, parsedStart));
            }
        }

        if (endDate) {
            const parsedEnd = new Date(String(endDate));
            if (!Number.isNaN(parsedEnd.getTime())) {
                parsedEnd.setHours(23, 59, 59, 999);
                filterConditions.push(lte(classes.createdAt, parsedEnd));
            }
        }

        const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;

        const countResult = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(classes)
            .leftJoin(subjects, eq(classes.subjectId, subjects.id))
            .leftJoin(user, eq(classes.teacherId, user.id))
            .where(whereClause);

        const totalCount = countResult[0]?.count ?? 0;

        const orderByClause =
            sortField === 'name'
                ? sortOrder === 'asc' ? asc(classes.name) : desc(classes.name)
                : sortField === 'capacity'
                    ? sortOrder === 'asc' ? asc(classes.capacity) : desc(classes.capacity)
                    : sortField === 'status'
                        ? sortOrder === 'asc' ? asc(classes.status) : desc(classes.status)
                        : sortOrder === 'asc' ? asc(classes.createdAt) : desc(classes.createdAt);

        const classesList = await db
            .select({
                ...getTableColumns(classes),
                subject: { ...getTableColumns(subjects) },
                teacher: { ...getTableColumns(user) },
                enrolledCount: sql<number>`cast((select count(*) from enrollments where enrollments.class_id = ${classes.id}) as int)`,
            })
            .from(classes)
            .leftJoin(subjects, eq(classes.subjectId, subjects.id))
            .leftJoin(user, eq(classes.teacherId, user.id))
            .where(whereClause)
            .orderBy(orderByClause)
            .limit(limitPerPage)
            .offset(offset);

        res.status(200).json({
            data: classesList,
            pagination: {
                page: currentPage,
                limit: limitPerPage,
                total: totalCount,
                totalPages: Math.ceil(totalCount / limitPerPage),
            }
        });

    } catch (e) {
        console.error(`GET /classes error ${e}`);
        res.status(500).json({ error: 'Failed to get classes' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const classId = Number(req.params.id);

        if (!Number.isFinite(classId)) return res.status(400).json({ error: 'No Class found.' });

        const [classDetails] = await db
            .select({
                ...getTableColumns(classes),
                subject: {
                    ...getTableColumns(subjects),
                },
                department: {
                    ...getTableColumns(departments),
                },
                teacher: {
                    ...getTableColumns(user),
                }
            })
            .from(classes)
            .leftJoin(subjects, eq(classes.subjectId, subjects.id))
            .leftJoin(user, eq(classes.teacherId, user.id))
            .leftJoin(departments, eq(subjects.departmentId, departments.id))
            .where(eq(classes.id, classId));

        if (!classDetails) return res.status(404).json({ error: 'No Class found.' });

        const enrolledStudents = await db
            .select({
                enrollmentId: enrollments.id,
                enrolledAt: enrollments.createdAt,
                student: { ...getTableColumns(user) },
            })
            .from(enrollments)
            .innerJoin(user, eq(enrollments.studentId, user.id))
            .where(eq(enrollments.classId, classId))
            .orderBy(desc(enrollments.createdAt));

        res.status(200).json({
            data: {
                ...classDetails,
                enrolledStudents,
                enrolledCount: enrolledStudents.length,
            }
        });
    } catch (e) {
        console.error(`GET /classes/:id error ${e}`);
        res.status(500).json({ error: 'Failed to get class details' });
    }
});

router.post('/', requireRole('admin', 'teacher'), async (req, res) => {
    try {
        const {
            name,
            subjectId,
            teacherId,
            capacity = 50,
            description,
            status = 'active',
            bannerUrl,
            bannerCldPubId,
            schedules = [],
        } = req.body;

        const [createdClass] = await db
            .insert(classes)
            .values({
                name,
                subjectId: Number(subjectId),
                teacherId,
                capacity: Number(capacity),
                description,
                status,
                bannerUrl,
                bannerCldPubId,
                inviteCode: generateInviteCode(),
                schedules: Array.isArray(schedules) ? schedules : [],
            })
            .returning();

        if (!createdClass) throw new Error("Failed to create class");

        res.status(201).json({ data: createdClass });
    } catch (e) {
        console.error(`POST /classes error ${e}`);
        res.status(500).json({ error: 'Failed to create class' });
    }
});

const updateClass = async (req: express.Request, res: express.Response) => {
    try {
        const classId = Number(req.params.id);
        if (!Number.isFinite(classId)) return res.status(400).json({ error: 'Invalid class ID' });

        const {
            name,
            subjectId,
            teacherId,
            capacity,
            description,
            status,
            bannerUrl,
            bannerCldPubId,
            schedules,
            regenerateInviteCode,
        } = req.body;

        const [updated] = await db
            .update(classes)
            .set({
                ...(name !== undefined ? { name } : {}),
                ...(subjectId !== undefined ? { subjectId: Number(subjectId) } : {}),
                ...(teacherId !== undefined ? { teacherId } : {}),
                ...(capacity !== undefined ? { capacity: Number(capacity) } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(status !== undefined ? { status } : {}),
                ...(bannerUrl !== undefined ? { bannerUrl } : {}),
                ...(bannerCldPubId !== undefined ? { bannerCldPubId } : {}),
                ...(schedules !== undefined ? { schedules } : {}),
                ...(regenerateInviteCode ? { inviteCode: generateInviteCode() } : {}),
            })
            .where(eq(classes.id, classId))
            .returning();

        if (!updated) return res.status(404).json({ error: 'Class not found' });
        res.status(200).json({ data: updated });
    } catch (e) {
        console.error(`UPDATE /classes/:id error ${e}`);
        res.status(500).json({ error: 'Failed to update class' });
    }
};

router.put('/:id', requireRole('admin', 'teacher'), updateClass);
router.patch('/:id', requireRole('admin', 'teacher'), updateClass);

router.delete('/:id', requireRole('admin'), async (req, res) => {
    try {
        const classId = Number(req.params.id);
        if (!Number.isFinite(classId)) return res.status(400).json({ error: 'Invalid class ID' });

        const [deleted] = await db.delete(classes).where(eq(classes.id, classId)).returning();
        if (!deleted) return res.status(404).json({ error: 'Class not found' });

        res.status(200).json({ data: deleted });
    } catch (e) {
        console.error(`DELETE /classes/:id error ${e}`);
        res.status(500).json({ error: 'Failed to delete class' });
    }
});

export default router;
